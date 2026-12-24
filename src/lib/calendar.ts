import { queryDeviceEvents, type RawDeviceEvent } from "@/lib/deviceCalendar";
import { ymd } from "@/lib/stats";

/**
 * Minimal iCalendar (.ics) reader: single events plus simple recurrences
 * (DAILY / WEEKLY with BYDAY / MONTHLY / YEARLY, INTERVAL, COUNT, UNTIL, EXDATE).
 * Times with a TZID or no zone are read as the device's local time.
 */

export interface CalendarEvent {
  id: string;
  title: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  /** Local date, YYYY-MM-DD */
  date: string;
  /** A later day of a multi-day event. It keeps the id of the first day. */
  continued?: boolean;
}

const URL_KEY = "doto_calendar_url";
const FILE_KEY = "doto_calendar_file";
const FILE_NAME_KEY = "doto_calendar_file_name";
const CACHE_KEY = "doto_calendar_cache";
const DEVICE_KEY = "doto_calendar_device";
const DEVICE_CACHE_KEY = "doto_calendar_device_cache";
const CACHE_MS = 3 * 60 * 60 * 1000;
export const CALENDAR_EVENT = "doto-calendar-updated";

function store(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function put(key: string, value: string): boolean {
  try {
    store()?.setItem(key, value);
    return true;
  } catch {
    return false; // storage full or blocked
  }
}

const notify = () => {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(CALENDAR_EVENT));
  } catch {
    /* ignore */
  }
};

export const getCalendarUrl = () => store()?.getItem(URL_KEY) ?? "";
export const getCalendarFileName = () => store()?.getItem(FILE_NAME_KEY) ?? "";
export const hasDeviceCalendar = () => store()?.getItem(DEVICE_KEY) != null;
export const hasCalendar = () =>
  Boolean(getCalendarUrl() || store()?.getItem(FILE_KEY) || hasDeviceCalendar());

export function saveCalendarUrl(url: string) {
  store()?.removeItem(DEVICE_KEY);
  store()?.removeItem(DEVICE_CACHE_KEY);
  store()?.removeItem(FILE_KEY);
  store()?.removeItem(FILE_NAME_KEY);
  store()?.removeItem(CACHE_KEY);
  put(URL_KEY, url.trim());
  notify();
}

/** Returns false if the file is not a calendar or does not fit in storage. */
export function saveCalendarFile(name: string, text: string): boolean {
  if (!text.includes("BEGIN:VCALENDAR")) return false;
  store()?.removeItem(DEVICE_KEY);
  store()?.removeItem(DEVICE_CACHE_KEY);
  store()?.removeItem(URL_KEY);
  store()?.removeItem(CACHE_KEY);
  if (!put(FILE_KEY, text)) return false;
  put(FILE_NAME_KEY, name);
  notify();
  return true;
}

export function clearCalendar() {
  for (const k of [URL_KEY, FILE_KEY, FILE_NAME_KEY, CACHE_KEY, DEVICE_KEY, DEVICE_CACHE_KEY]) {
    store()?.removeItem(k);
  }
  notify();
}

/** Last calendar text we have, without any network. */
export function cachedCalendarText(): string {
  const file = store()?.getItem(FILE_KEY);
  if (file) return file;
  try {
    const raw = store()?.getItem(CACHE_KEY);
    return raw ? ((JSON.parse(raw) as { text?: string }).text ?? "") : "";
  } catch {
    return "";
  }
}

type NativeHttp = {
  get: (o: { url: string; responseType?: string }) => Promise<{ status: number; data: unknown }>;
};

/** Native HTTP when running inside the Android app (no CORS), plain fetch otherwise. */
async function httpGet(url: string, signal?: AbortSignal): Promise<string> {
  const native = (globalThis as { Capacitor?: { Plugins?: { CapacitorHttp?: NativeHttp } } })
    .Capacitor?.Plugins?.CapacitorHttp;
  if (native?.get) {
    const res = await native.get({ url, responseType: "text" });
    if (res.status >= 400) throw new Error(`Falha ao carregar a agenda (${res.status}).`);
    return typeof res.data === "string" ? res.data : String(res.data ?? "");
  }
  try {
    const res = await fetch(url, signal ? { signal } : {});
    if (!res.ok) throw new Error(`Falha ao carregar a agenda (${res.status}).`);
    return await res.text();
  } catch (e) {
    if (e instanceof TypeError) {
      throw new Error(
        "Não foi possível abrir o link da agenda (bloqueado pelo navegador). Envie o arquivo .ics.",
      );
    }
    throw e;
  }
}

/**
 * The calendar text from the linked file or link. A link is only downloaded
 * again after 3 hours (or when forced); if the download fails the last copy is used.
 */
export async function loadCalendarText(force = false, signal?: AbortSignal): Promise<string> {
  const file = store()?.getItem(FILE_KEY);
  if (file) return file;
  const url = getCalendarUrl();
  if (!url) throw new Error("Nenhuma agenda conectada.");

  let stale = "";
  try {
    const raw = store()?.getItem(CACHE_KEY);
    if (raw) {
      const c = JSON.parse(raw) as { at?: number; text?: string };
      stale = c.text ?? "";
      if (!force && stale && typeof c.at === "number" && Date.now() - c.at < CACHE_MS) return stale;
    }
  } catch {
    /* ignore a broken cache */
  }

  try {
    const clean = url.replace(/^webcal:/i, "https:");
    if (!/^https:\/\//i.test(clean)) {
      throw new Error("O endereço da agenda deve começar com https:// ou webcal://");
    }
    const text = await httpGet(clean, signal);
    if (!text.includes("BEGIN:VCALENDAR"))
      throw new Error("Esse endereço não devolveu uma agenda.");
    put(CACHE_KEY, JSON.stringify({ at: Date.now(), text }));
    notify();
    return text;
  } catch (e) {
    if (stale) return stale;
    throw e;
  }
}

interface Prop {
  name: string;
  params: Record<string, string>;
  value: string;
}

function unfold(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split(/\r?\n/)) {
    if ((raw.startsWith(" ") || raw.startsWith("\t")) && out.length > 0) {
      out[out.length - 1] += raw.slice(1);
    } else {
      out.push(raw);
    }
  }
  return out;
}

function parseProp(line: string): Prop | null {
  const colon = line.indexOf(":");
  if (colon < 1) return null;
  const [name = "", ...paramParts] = line.slice(0, colon).split(";");
  const params: Record<string, string> = {};
  for (const part of paramParts) {
    const eq = part.indexOf("=");
    if (eq > 0) params[part.slice(0, eq).toUpperCase()] = part.slice(eq + 1);
  }
  return { name: name.toUpperCase(), params, value: line.slice(colon + 1) };
}

const unescapeText = (s: string) =>
  s
    .replace(/\\n/gi, " ")
    .replace(/\\([,;\\])/g, "$1")
    .trim();

/** 20261026, 20261026T150000, 20261026T180000Z -> Date (+ whether it had a time). */
function parseDate(value: string, allDayHint: boolean): { date: Date; allDay: boolean } | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h, mi, se, z] = m;
  const allDay = allDayHint || h === undefined;
  if (allDay) return { date: new Date(Number(y), Number(mo) - 1, Number(d)), allDay: true };
  if (z) {
    return {
      date: new Date(
        Date.UTC(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se ?? 0)),
      ),
      allDay: false,
    };
  }
  return {
    date: new Date(Number(y), Number(mo) - 1, Number(d), Number(h), Number(mi), Number(se ?? 0)),
    allDay: false,
  };
}

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

interface Rule {
  freq: string;
  interval: number;
  count: number | null;
  until: Date | null;
  /** Weekdays (0 = Sunday); `nth` is the ordinal in "2TU" (second) or "-1FR" (last), 0 = every. */
  byDay: { day: number; nth: number }[];
  byMonthDay: number[];
  byMonth: number[];
  bySetPos: number[];
}

function parseRule(value: string): Rule {
  const parts: Record<string, string> = {};
  for (const kv of value.split(";")) {
    const eq = kv.indexOf("=");
    if (eq > 0) parts[kv.slice(0, eq).toUpperCase()] = kv.slice(eq + 1);
  }
  const until = parts["UNTIL"] ? (parseDate(parts["UNTIL"], false)?.date ?? null) : null;
  return {
    freq: parts["FREQ"] ?? "",
    interval: Math.max(1, Number(parts["INTERVAL"] ?? 1) || 1),
    count: parts["COUNT"] ? Number(parts["COUNT"]) || null : null,
    until,
    byDay: (parts["BYDAY"] ?? "")
      .split(",")
      .map((c) => ({
        day: DAY_CODES.indexOf(c.replace(/^[+-]?\d+/, "")),
        nth: Number(/^[+-]?\d+/.exec(c)?.[0] ?? 0),
      }))
      .filter((d) => d.day >= 0),
    byMonthDay: numbers(parts["BYMONTHDAY"]),
    byMonth: numbers(parts["BYMONTH"]),
    bySetPos: numbers(parts["BYSETPOS"]),
  };
}

const numbers = (list?: string) => (list ?? "").split(",").map(Number).filter(Boolean);

const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const dayDiff = (a: Date, b: Date) =>
  Math.round((startOfDay(b).getTime() - startOfDay(a).getTime()) / 864e5);

function mondayOf(d: Date): Date {
  const x = startOfDay(d);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

/** Positive counts from the start of the month, negative from its end. */
const nthMatches = (nth: number, index: number, total: number) =>
  nth > 0 ? index === nth : index === nth + total + 1;

/** Is `day` one of the days a monthly (or yearly) rule picks inside its month? */
function matchesInMonth(rule: Rule, start: Date, day: Date): boolean {
  const date = day.getDate();
  const length = new Date(day.getFullYear(), day.getMonth() + 1, 0).getDate();
  const weekday = (d: number) => new Date(day.getFullYear(), day.getMonth(), d).getDay();

  if (rule.byMonthDay.length > 0) {
    return (
      rule.byMonthDay.some((n) => nthMatches(n, date, length)) &&
      (rule.byDay.length === 0 || rule.byDay.some((d) => d.day === day.getDay()))
    );
  }
  if (rule.byDay.length === 0) return date === start.getDate();

  const picked: number[] = [];
  for (let d = 1; d <= length; d++) {
    const chosen = rule.byDay.some((rd) => {
      if (rd.day !== weekday(d)) return false;
      if (rd.nth === 0) return true;
      const index = Math.ceil(d / 7);
      const total = index + Math.floor((length - d) / 7);
      return nthMatches(rd.nth, index, total);
    });
    if (chosen) picked.push(d);
  }
  const position = picked.indexOf(date) + 1;
  if (position === 0) return false;
  return (
    rule.bySetPos.length === 0 || rule.bySetPos.some((n) => nthMatches(n, position, picked.length))
  );
}

/** Does `day` fall on an occurrence of `rule` that starts on `start`'s date? */
function matches(rule: Rule, start: Date, day: Date): boolean {
  const n = dayDiff(start, day);
  if (n < 0) return false;
  if (rule.byMonth.length > 0 && !rule.byMonth.includes(day.getMonth() + 1)) return false;
  const years = day.getFullYear() - start.getFullYear();
  switch (rule.freq) {
    case "DAILY":
      return (
        n % rule.interval === 0 &&
        (rule.byDay.length === 0 || rule.byDay.some((d) => d.day === day.getDay()))
      );
    case "WEEKLY": {
      const days = rule.byDay.length > 0 ? rule.byDay.map((d) => d.day) : [start.getDay()];
      const weeks = Math.round(dayDiff(mondayOf(start), mondayOf(day)) / 7);
      return weeks % rule.interval === 0 && days.includes(day.getDay());
    }
    case "MONTHLY": {
      const months = years * 12 + day.getMonth() - start.getMonth();
      return months % rule.interval === 0 && matchesInMonth(rule, start, day);
    }
    case "YEARLY":
      return (
        years % rule.interval === 0 &&
        (rule.byMonth.length > 0 || day.getMonth() === start.getMonth()) &&
        matchesInMonth(rule, start, day)
      );
    default:
      return false;
  }
}

interface RawEvent {
  uid: string;
  title: string;
  start: Date;
  end: Date | null;
  allDay: boolean;
  rule: Rule | null;
  exdates: Set<string>;
  recurrenceId: string | null;
  cancelled: boolean;
}

function readEvents(text: string): RawEvent[] {
  const lines = unfold(text);
  const events: RawEvent[] = [];
  let cur: Prop[] | null = null;
  for (const line of lines) {
    if (line === "BEGIN:VEVENT") {
      cur = [];
      continue;
    }
    if (line === "END:VEVENT" && cur) {
      const get = (n: string) => cur?.find((p) => p.name === n);
      const dtstart = get("DTSTART");
      const parsed = dtstart ? parseDate(dtstart.value, dtstart.params["VALUE"] === "DATE") : null;
      if (dtstart && parsed) {
        const dtend = get("DTEND");
        const end = dtend ? parseDate(dtend.value, dtend.params["VALUE"] === "DATE") : null;
        const rrule = get("RRULE");
        const exdates = new Set<string>();
        for (const p of cur.filter((x) => x.name === "EXDATE")) {
          for (const v of p.value.split(",")) {
            const d = parseDate(v, p.params["VALUE"] === "DATE");
            if (d) exdates.add(ymd(d.date));
          }
        }
        const rid = get("RECURRENCE-ID");
        const ridDate = rid ? parseDate(rid.value, rid.params["VALUE"] === "DATE") : null;
        events.push({
          uid: get("UID")?.value ?? `${events.length}`,
          title: unescapeText(get("SUMMARY")?.value ?? "(sem título)") || "(sem título)",
          start: parsed.date,
          end: end?.date ?? null,
          allDay: parsed.allDay,
          rule: rrule ? parseRule(rrule.value) : null,
          exdates,
          recurrenceId: ridDate ? ymd(ridDate.date) : null,
          cancelled: get("STATUS")?.value.toUpperCase() === "CANCELLED",
        });
      }
      cur = null;
      continue;
    }
    if (cur) {
      const p = parseProp(line);
      if (p) cur.push(p);
    }
  }
  return events;
}

const MAX_SPAN_DAYS = 62;

/**
 * How many days an event covers. An all-day `end` is the day after the last one.
 * Timed events shorter than a day stay on their start date, even past midnight.
 */
function spanDays(start: Date, end: Date | null, allDay: boolean): number {
  if (!end) return 1;
  let days = 1;
  if (allDay) days = dayDiff(start, end);
  else if (end.getTime() - start.getTime() >= 864e5) {
    days = dayDiff(start, new Date(end.getTime() - 1)) + 1;
  }
  return Math.min(MAX_SPAN_DAYS, Math.max(1, days));
}

/** One entry for each day of the event that is inside the range. */
function spread(event: CalendarEvent, days: number, from: string, to: string): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  const day = startOfDay(event.start);
  for (let i = 0; i < days; i++, day.setDate(day.getDate() + 1)) {
    const date = ymd(day);
    if (date >= from && date <= to) out.push({ ...event, date, ...(i ? { continued: true } : {}) });
  }
  return out;
}

/** Events that fall between two local dates (inclusive), sorted by start. */
export function parseIcs(text: string, fromDate: string, toDate: string): CalendarEvent[] {
  const raw = readEvents(text);
  const from = startOfDay(new Date(`${fromDate}T12:00:00`));
  const to = startOfDay(new Date(`${toDate}T12:00:00`));

  // Moved single occurrences replace the generated one on their original date.
  const replaced = new Set(
    raw.filter((e) => e.recurrenceId).map((e) => `${e.uid}|${e.recurrenceId}`),
  );

  const out: CalendarEvent[] = [];
  const push = (e: RawEvent, start: Date) => {
    const duration = e.end ? e.end.getTime() - e.start.getTime() : null;
    const event: CalendarEvent = {
      id: `${e.uid}|${ymd(start)}`,
      title: e.title,
      start,
      end: duration === null ? null : new Date(start.getTime() + duration),
      allDay: e.allDay,
      date: ymd(start),
    };
    out.push(...spread(event, spanDays(e.start, e.end, e.allDay), fromDate, toDate));
  };

  for (const e of raw) {
    if (e.cancelled) continue;
    if (!e.rule || e.recurrenceId) {
      push(e, e.start);
      continue;
    }
    let count = 0;
    const last = e.rule.until && e.rule.until < to ? e.rule.until : to;
    const startDay = startOfDay(e.start);
    // An occurrence that began before the range can still reach into it.
    const earliest = new Date(from);
    earliest.setDate(earliest.getDate() - (spanDays(e.start, e.end, e.allDay) - 1));
    // Without COUNT the pattern can be checked directly, so old events skip ahead.
    const day = e.rule.count === null && startDay < earliest ? earliest : new Date(startDay);
    for (let i = 0; i < 4000 && day <= last; i++, day.setDate(day.getDate() + 1)) {
      if (!matches(e.rule, e.start, day)) continue;
      count++;
      if (e.rule.count !== null && count > e.rule.count) break;
      const key = ymd(day);
      if (e.exdates.has(key) || replaced.has(`${e.uid}|${key}`)) continue;
      const start = new Date(day);
      start.setHours(e.start.getHours(), e.start.getMinutes(), 0, 0);
      push(e, e.allDay ? new Date(day) : start);
    }
  }

  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

export const timeLabel = (e: CalendarEvent) =>
  e.allDay
    ? "dia todo"
    : `${String(e.start.getHours()).padStart(2, "0")}:${String(e.start.getMinutes()).padStart(2, "0")}`;

// ---- Calendar on the phone (Android calendar provider) ---------------------

/** Which calendars of the phone to use. null = all of them. */
export function getDeviceSelection(): string[] | null {
  try {
    const raw = store()?.getItem(DEVICE_KEY);
    const ids = raw ? (JSON.parse(raw) as { ids?: string[] | null }).ids : null;
    return Array.isArray(ids) ? ids : null;
  } catch {
    return null;
  }
}

export function saveDeviceSource(ids: string[] | null) {
  store()?.removeItem(URL_KEY);
  store()?.removeItem(FILE_KEY);
  store()?.removeItem(FILE_NAME_KEY);
  store()?.removeItem(CACHE_KEY);
  store()?.removeItem(DEVICE_CACHE_KEY);
  put(DEVICE_KEY, JSON.stringify({ ids }));
  notify();
}

/**
 * Android stores all-day events as midnight UTC of the day, so the date comes from
 * the UTC parts; timed events use the local time.
 */
export function mapDeviceEvents(raw: RawDeviceEvent[], from: string, to: string): CalendarEvent[] {
  const out: CalendarEvent[] = [];
  for (const r of raw) {
    if (typeof r.startDate !== "number" || !Number.isFinite(r.startDate)) continue;
    const allDay = Boolean(r.isAllDay);
    const local = (ms: number) => {
      const d = new Date(ms);
      return allDay ? new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) : d;
    };
    const start = local(r.startDate);
    const end = typeof r.endDate === "number" ? local(r.endDate) : null;
    const date = ymd(start);
    const event: CalendarEvent = {
      id: `${r.id}|${date}`,
      title: (r.title ?? "").trim() || "(sem título)",
      start,
      end: allDay ? null : end,
      allDay,
      date,
    };
    out.push(...spread(event, spanDays(start, end, allDay), from, to));
  }
  return out.sort((a, b) => a.start.getTime() - b.start.getTime());
}

interface StoredEvent {
  id: string;
  title: string;
  s: number;
  e: number | null;
  allDay: boolean;
  date: string;
  continued?: boolean;
}

function rememberDeviceEvents(events: CalendarEvent[]) {
  const list: StoredEvent[] = events.slice(0, 300).map((e) => ({
    id: e.id,
    title: e.title,
    s: e.start.getTime(),
    e: e.end ? e.end.getTime() : null,
    allDay: e.allDay,
    date: e.date,
    ...(e.continued ? { continued: true } : {}),
  }));
  put(DEVICE_CACHE_KEY, JSON.stringify({ at: Date.now(), events: list }));
  notify();
}

function cachedDeviceEvents(from: string, to: string): CalendarEvent[] {
  try {
    const raw = store()?.getItem(DEVICE_CACHE_KEY);
    if (!raw) return [];
    const list = (JSON.parse(raw) as { events?: StoredEvent[] }).events ?? [];
    return list
      .filter((e) => e.date >= from && e.date <= to)
      .map((e) => ({
        id: e.id,
        title: e.title,
        start: new Date(e.s),
        end: e.e === null ? null : new Date(e.e),
        allDay: e.allDay,
        date: e.date,
        ...(e.continued ? { continued: true } : {}),
      }));
  } catch {
    return [];
  }
}

/**
 * Events between two local dates (YYYY-MM-DD) from whichever source is linked.
 * `remember` keeps the result for the screens that read without waiting.
 */
export async function loadEvents(
  from: string,
  to: string,
  opts: { force?: boolean; remember?: boolean; signal?: AbortSignal } = {},
): Promise<CalendarEvent[]> {
  if (hasDeviceCalendar()) {
    const selected = getDeviceSelection();
    const raw = await queryDeviceEvents(from, to);
    const events = mapDeviceEvents(
      selected ? raw.filter((r) => r.calendarId != null && selected.includes(r.calendarId)) : raw,
      from,
      to,
    );
    if (opts.remember) rememberDeviceEvents(events);
    return events;
  }
  return parseIcs(await loadCalendarText(opts.force ?? false, opts.signal), from, to);
}

/** Same as loadEvents but only from what is already saved: instant, no network. */
export function cachedEvents(from: string, to: string): CalendarEvent[] {
  if (hasDeviceCalendar()) return cachedDeviceEvents(from, to);
  const text = cachedCalendarText();
  if (!text) return [];
  try {
    return parseIcs(text, from, to);
  } catch {
    return [];
  }
}
