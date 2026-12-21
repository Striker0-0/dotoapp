import { Capacitor, registerPlugin, type PluginListenerHandle } from "@capacitor/core";
import { requestNotifyPermission } from "@/lib/notify";

/**
 * Wake-Up Timer bridge. The alarm itself (exact scheduling, sound, shake counting, lock-screen
 * view) lives in the Android service; this file only sends commands and reads its state.
 */

export type WakeUpState = "IDLE" | "ARMED" | "RINGING" | "SHAKING" | "DISMISSED";

export interface WakeUpStatus {
  state: WakeUpState;
  remainingShakes: number;
  /** Shakes needed to dismiss the alarm (user setting). */
  requiredShakes: number;
  /** Wall-clock ms at which the countdown ends (ARMED). */
  targetAt: number;
  lastDurationMs: number;
  /** "" = the device's default alarm sound. */
  soundUri: string;
  soundTitle: string;
  /** True when the saved sound disappeared and the default was restored. */
  soundFallback?: boolean;
}

export interface WakeUpPermissions {
  notifications: boolean;
  exactAlarm: boolean;
  fullScreenIntent: boolean;
  batteryUnrestricted: boolean;
}

export interface WakeUpSound {
  uri: string;
  title: string;
  category: "alarm" | "ringtone" | "notification";
}

interface WakeUpPlugin {
  getStatus(): Promise<WakeUpStatus>;
  getPermissions(): Promise<WakeUpPermissions>;
  start(opts: { durationMs: number }): Promise<{ targetAt: number }>;
  cancel(): Promise<void>;
  setRequiredShakes(opts: { count: number }): Promise<{ requiredShakes: number }>;
  openAlarm(): Promise<void>;
  listSounds(): Promise<{ sounds: WakeUpSound[]; selectedUri: string }>;
  setSound(opts: { uri: string; title: string }): Promise<void>;
  previewSound(opts: { uri: string }): Promise<void>;
  stopPreview(): Promise<void>;
  openExactAlarmSettings(): Promise<void>;
  openFullScreenIntentSettings(): Promise<void>;
  openBatterySettings(): Promise<void>;
  addListener(
    event: "stateChange",
    cb: (status: WakeUpStatus) => void,
  ): Promise<PluginListenerHandle>;
  addListener(event: "previewEnded", cb: () => void): Promise<PluginListenerHandle>;
}

const WakeUp = registerPlugin<WakeUpPlugin>("WakeUp");

export const wakeUpSupported = () => Capacitor.isNativePlatform();

export const getWakeUpStatus = () => WakeUp.getStatus();
export const getWakeUpPermissions = () => WakeUp.getPermissions();
export const cancelWakeUp = () => WakeUp.cancel();

/** Allowed shake counts (mirrors WakeUpConfig on the Android side). */
export const MIN_SHAKES = 1;
export const MAX_SHAKES = 100;
export const DEFAULT_SHAKES = 30;
export const clampShakes = (n: number) =>
  Math.min(MAX_SHAKES, Math.max(MIN_SHAKES, Math.round(Number.isFinite(n) ? n : DEFAULT_SHAKES)));
export const saveRequiredShakes = (count: number) => WakeUp.setRequiredShakes({ count });
export const openAlarmScreen = () => WakeUp.openAlarm();
export const listSounds = () => WakeUp.listSounds();
export const saveSound = (uri: string, title: string) => WakeUp.setSound({ uri, title });
export const previewSound = (uri: string) => WakeUp.previewSound({ uri });
export const stopPreview = () => WakeUp.stopPreview().catch(() => undefined);
export const openExactAlarmSettings = () => WakeUp.openExactAlarmSettings();
export const openFullScreenIntentSettings = () => WakeUp.openFullScreenIntentSettings();
export const openBatterySettings = () => WakeUp.openBatterySettings();

/** Subscribes to state changes pushed by the service. Returns an unsubscribe function. */
export function onWakeUpChange(cb: (s: WakeUpStatus) => void): () => void {
  let handle: PluginListenerHandle | null = null;
  let cancelled = false;
  void WakeUp.addListener("stateChange", cb).then((h) => {
    if (cancelled) void h.remove();
    else handle = h;
  });
  return () => {
    cancelled = true;
    if (handle) void handle.remove();
  };
}

export function onPreviewEnded(cb: () => void): () => void {
  let handle: PluginListenerHandle | null = null;
  let cancelled = false;
  void WakeUp.addListener("previewEnded", cb).then((h) => {
    if (cancelled) void h.remove();
    else handle = h;
  });
  return () => {
    cancelled = true;
    if (handle) void handle.remove();
  };
}

export type StartFailure =
  | "invalid_duration"
  | "notifications_denied"
  | "exact_alarm_denied"
  | "already_active"
  | "service_failed";

export type StartResult = { ok: true; targetAt: number } | { ok: false; code: StartFailure };

/** Asks for what the alarm needs, then starts the countdown. */
export async function startWakeUp(durationMs: number): Promise<StartResult> {
  if (durationMs < 1000) return { ok: false, code: "invalid_duration" };
  if (!(await requestNotifyPermission())) return { ok: false, code: "notifications_denied" };
  try {
    const { targetAt } = await WakeUp.start({ durationMs });
    return { ok: true, targetAt };
  } catch (e) {
    const code = (e as { code?: string }).code;
    const known: StartFailure[] = [
      "invalid_duration",
      "notifications_denied",
      "exact_alarm_denied",
      "already_active",
    ];
    return { ok: false, code: known.find((k) => k === code) ?? "service_failed" };
  }
}

export const failureText: Record<StartFailure, string> = {
  invalid_duration: "Escolha um tempo maior que zero.",
  notifications_denied:
    "Libere as notificações do app nas configurações do Android. Sem elas o alarme não aparece na tela bloqueada.",
  exact_alarm_denied:
    "Permita “Alarmes e lembretes” para o app. Sem isso o Android não acorda o celular na hora certa.",
  already_active: "Já existe um despertar em andamento.",
  service_failed: "Não consegui iniciar o despertar. Tente de novo.",
};

// ---- helpers --------------------------------------------------------------------------------

export function splitDuration(ms: number): { h: number; m: number; s: number } {
  const total = Math.max(0, Math.round(ms / 1000));
  return { h: Math.floor(total / 3600) % 24, m: Math.floor(total / 60) % 60, s: total % 60 };
}

export const joinDuration = (h: number, m: number, s: number) => (h * 3600 + m * 60 + s) * 1000;

const pad = (n: number) => String(n).padStart(2, "0");

/** 3725000 -> "01:02:05" (rounds up so it never shows 00:00:00 before it fires). */
export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor(total / 60) % 60)}:${pad(total % 60)}`;
}

export const formatClock = (at: number) =>
  new Date(at).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
