import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { requestNotifyPermission } from "@/lib/notify";

/**
 * Alarm clock bridge. Alarms live in native storage (so they can ring after a reboot without this
 * web view running); this file only sends commands and reads state. Weekdays are numbered like
 * JavaScript's Date: 0 = Sunday ... 6 = Saturday.
 */

export interface Alarm {
  id: number;
  hour: number;
  minute: number;
  /** Empty = rings once, then switches itself off. */
  repeatDays: number[];
  enabled: boolean;
  label: string;
  /** "" = the device's default alarm sound. */
  soundUri: string;
  soundTitle: string;
  /** True when the saved sound disappeared and the default is used instead. */
  soundFallback?: boolean;
  /** Wall-clock ms of the next ring (0 when off). */
  nextTriggerAt: number;
}

export type AlarmDraft = Pick<
  Alarm,
  "hour" | "minute" | "repeatDays" | "label" | "soundUri" | "soundTitle"
> & {
  id?: number | undefined;
};

export type RingState = "IDLE" | "RINGING" | "SHAKING" | "DISMISSED";

export interface RingStatus {
  state: RingState;
  remainingShakes: number;
  /** Shakes needed to dismiss an alarm (user setting). */
  requiredShakes: number;
  activeAlarmId: number;
}

export interface AlarmsSnapshot extends RingStatus {
  alarms: Alarm[];
  /** The device's own 12h/24h setting. */
  is24Hour: boolean;
  /** 1 = Sunday ... 7 = Saturday (the locale's week start). */
  firstDayOfWeek: number;
}

export interface AlarmPermissions {
  notifications: boolean;
  exactAlarm: boolean;
  fullScreenIntent: boolean;
  overlay: boolean;
  batteryUnrestricted: boolean;
}

export interface AlarmSound {
  uri: string;
  title: string;
  category: "alarm" | "ringtone" | "notification";
}

interface SaveResult {
  alarm: Alarm;
  nextTriggerAt: number;
  /** Native clock at the time of the call (avoids phone/web clock skew in the confirmation text). */
  now: number;
}

interface AlarmsPlugin {
  getAlarms(): Promise<AlarmsSnapshot>;
  getStatus(): Promise<RingStatus>;
  getPermissions(): Promise<AlarmPermissions>;
  saveAlarm(opts: { alarm: AlarmDraft & { enabled: boolean } }): Promise<SaveResult>;
  setAlarmEnabled(opts: { id: number; enabled: boolean }): Promise<SaveResult>;
  deleteAlarm(opts: { id: number }): Promise<void>;
  setRequiredShakes(opts: { count: number }): Promise<{ requiredShakes: number }>;
  openAlarm(): Promise<void>;
  listSounds(): Promise<{ sounds: AlarmSound[] }>;
  previewSound(opts: { uri: string }): Promise<void>;
  stopPreview(): Promise<void>;
  openExactAlarmSettings(): Promise<void>;
  openFullScreenIntentSettings(): Promise<void>;
  openBatterySettings(): Promise<void>;
  openOverlaySettings(): Promise<void>;
  openNotificationSettings(): Promise<void>;
  addListener(event: "stateChange", cb: (s: RingStatus) => void): Promise<PluginListenerHandle>;
  addListener(event: "alarmsChanged", cb: () => void): Promise<PluginListenerHandle>;
  addListener(event: "previewEnded", cb: () => void): Promise<PluginListenerHandle>;
}

const Alarms = registerPlugin<AlarmsPlugin>("Alarms");

export const alarmsSupported = () => Capacitor.isNativePlatform();

export const getAlarms = () => Alarms.getAlarms();
export const getAlarmPermissions = () => Alarms.getPermissions();
export const openAlarmScreen = () => Alarms.openAlarm();
export const listSounds = () => Alarms.listSounds();
export const previewSound = (uri: string) => Alarms.previewSound({ uri });
export const stopPreview = () => Alarms.stopPreview().catch(() => undefined);
export const openExactAlarmSettings = () => Alarms.openExactAlarmSettings();
export const openFullScreenIntentSettings = () => Alarms.openFullScreenIntentSettings();
export const openBatterySettings = () => Alarms.openBatterySettings();
export const openOverlaySettings = () => Alarms.openOverlaySettings();
export const openNotificationSettings = () => Alarms.openNotificationSettings();

/** Allowed shake counts (mirrors WakeUpConfig on the Android side). */
export const MIN_SHAKES = 1;
export const MAX_SHAKES = 100;
export const DEFAULT_SHAKES = 30;
export const clampShakes = (n: number) =>
  Math.min(MAX_SHAKES, Math.max(MIN_SHAKES, Math.round(Number.isFinite(n) ? n : DEFAULT_SHAKES)));
export const saveRequiredShakes = (count: number) => Alarms.setRequiredShakes({ count });

type Unsubscribe = () => void;

function listen(subscribe: () => Promise<PluginListenerHandle>): Unsubscribe {
  let handle: PluginListenerHandle | null = null;
  let cancelled = false;
  void subscribe().then((h) => {
    if (cancelled) void h.remove();
    else handle = h;
  });
  return () => {
    cancelled = true;
    if (handle) void handle.remove();
  };
}

export const onRingChange = (cb: (s: RingStatus) => void): Unsubscribe =>
  listen(() => Alarms.addListener("stateChange", cb));
export const onAlarmsChanged = (cb: () => void): Unsubscribe =>
  listen(() => Alarms.addListener("alarmsChanged", cb));
export const onPreviewEnded = (cb: () => void): Unsubscribe =>
  listen(() => Alarms.addListener("previewEnded", cb));

// ---- saving / toggling / deleting -----------------------------------------------------------

export type AlarmFailure =
  "notifications_denied" | "exact_alarm_denied" | "ringing" | "not_found" | "failed";

export type AlarmResult =
  { ok: true; alarm: Alarm; untilMs: number } | { ok: false; code: AlarmFailure };

const KNOWN_FAILURES: AlarmFailure[] = [
  "notifications_denied",
  "exact_alarm_denied",
  "ringing",
  "not_found",
];

function failure(e: unknown): AlarmResult {
  const code = (e as { code?: string }).code;
  return { ok: false, code: KNOWN_FAILURES.find((k) => k === code) ?? "failed" };
}

const toResult = (r: SaveResult): AlarmResult => ({
  ok: true,
  alarm: r.alarm,
  untilMs: Math.max(0, r.nextTriggerAt - r.now),
});

/** Creates or edits an alarm and turns it on. Asks for the notification permission first. */
export async function saveAlarm(draft: AlarmDraft): Promise<AlarmResult> {
  if (!(await requestNotifyPermission())) return { ok: false, code: "notifications_denied" };
  try {
    return toResult(await Alarms.saveAlarm({ alarm: { ...draft, enabled: true } }));
  } catch (e) {
    return failure(e);
  }
}

export async function setAlarmEnabled(id: number, enabled: boolean): Promise<AlarmResult> {
  if (enabled && !(await requestNotifyPermission()))
    return { ok: false, code: "notifications_denied" };
  try {
    return toResult(await Alarms.setAlarmEnabled({ id, enabled }));
  } catch (e) {
    return failure(e);
  }
}

export async function deleteAlarm(
  id: number,
): Promise<{ ok: true } | { ok: false; code: AlarmFailure }> {
  try {
    await Alarms.deleteAlarm({ id });
    return { ok: true };
  } catch (e) {
    const r = failure(e);
    return r.ok ? { ok: true } : r;
  }
}

export const failureText: Record<AlarmFailure, string> = {
  notifications_denied:
    "Libere as notificações do app nas configurações do Android. Sem elas o alarme não aparece na tela bloqueada.",
  exact_alarm_denied:
    "Permita “Alarmes e lembretes” para o app. Sem isso o Android não toca o alarme na hora certa.",
  ringing: "Este alarme está tocando agora. Desligue-o chacoalhando o celular.",
  not_found: "Esse alarme não existe mais.",
  failed: "Não consegui concluir. Tente de novo.",
};

// ---- display helpers ------------------------------------------------------------------------

const DAY_ABBR = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
const DAY_NAME = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"];
const DAY_INITIAL = ["D", "S", "T", "Q", "Q", "S", "S"];

export const dayAbbr = (d: number) => DAY_ABBR[d] ?? "";
export const dayName = (d: number) => DAY_NAME[d] ?? "";
export const dayInitial = (d: number) => DAY_INITIAL[d] ?? "";

/** Weekday numbers in display order, starting at the locale's first day (1 = Sunday ... 7 = Saturday). */
export function weekOrder(firstDayOfWeek: number): number[] {
  const start = (((firstDayOfWeek - 1) % 7) + 7) % 7;
  return Array.from({ length: 7 }, (_, i) => (start + i) % 7);
}

/** "Uma vez", "Todos os dias", "Dias úteis", "Fins de semana" or "Seg, Qua, Sex". */
export function repeatSummary(days: number[], firstDayOfWeek = 1): string {
  const set = new Set(days.filter((d) => d >= 0 && d <= 6));
  if (set.size === 0) return "Uma vez";
  if (set.size === 7) return "Todos os dias";
  const is = (want: number[]) => set.size === want.length && want.every((d) => set.has(d));
  if (is([1, 2, 3, 4, 5])) return "Dias úteis";
  if (is([0, 6])) return "Fins de semana";
  return weekOrder(firstDayOfWeek)
    .filter((d) => set.has(d))
    .map(dayAbbr)
    .join(", ");
}

const pad2 = (n: number) => String(n).padStart(2, "0");

/** 24h: "06:30". 12h: "6:30" with period "AM"/"PM". */
export function formatAlarmTime(
  hour: number,
  minute: number,
  is24Hour: boolean,
): { text: string; period: string } {
  if (is24Hour) return { text: `${pad2(hour)}:${pad2(minute)}`, period: "" };
  const h12 = hour % 12 === 0 ? 12 : hour % 12;
  return { text: `${h12}:${pad2(minute)}`, period: hour < 12 ? "AM" : "PM" };
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * "Alarme definido para daqui a 6 horas e 42 minutos". Confirmation text only; the alarm is always
 * set by time of day, never by a duration.
 */
export function timeUntilText(ms: number): string {
  const totalMinutes = Math.max(0, Math.ceil(ms / 60_000));
  if (totalMinutes < 1) return "Alarme definido para daqui a menos de 1 minuto";
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const minutes = totalMinutes % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(plural(days, "dia", "dias"));
  if (hours > 0) parts.push(plural(hours, "hora", "horas"));
  if (minutes > 0) parts.push(plural(minutes, "minuto", "minutos"));
  const text =
    parts.length > 1 ? `${parts.slice(0, -1).join(", ")} e ${parts[parts.length - 1]}` : parts[0];
  return `Alarme definido para daqui a ${text}`;
}
