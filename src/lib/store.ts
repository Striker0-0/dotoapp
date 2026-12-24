import { create } from "zustand";
import { persist } from "zustand/middleware";

export type Recurrence = "Once" | "Repetitive";
export type TrackingType = "Simple" | "Time" | "Count";

export interface HistoryEntry {
  id: string;
  date: string;
  amountLogged: number;
  dailyTaskId?: string;
}

/** Optional goal for a repetitive task, measured per calendar week (Mon-Sun). */
export type WeeklyGoal =
  /** Do it on at least `target` different days (7 = every day). */
  | { kind: "days"; target: number }
  /** Log at least `target` minutes (Time) or reps (Count) in the week. */
  | { kind: "amount"; target: number };

/** Rules the app applies by itself from the linked calendar. No AI calls involved. */
export interface AutoPlanSettings {
  /** Put today's calendar events into My Day. */
  addEvents: boolean;
  /** Also add all-day events (birthdays, holidays...). Timed events are always added. */
  includeAllDay: boolean;
  /** Add study time shortly before events that look like exams. */
  examPrep: boolean;
  /** Comma separated words that make an event count as an exam. */
  examKeywords: string;
  studyMinutes: number;
  /** How many days before the exam the study time is planned (1 = the day before). */
  daysBefore: number;
}

export const defaultAutoplan: AutoPlanSettings = {
  addEvents: true,
  includeAllDay: true,
  examPrep: true,
  examKeywords: "prova, teste, avalia, exame, exam, quiz, midterm, test",
  studyMinutes: 120,
  daysBefore: 1,
};

/** Local reminders on the phone. Content is built from the app's own data, no AI calls. */
export interface NotifySettings {
  enabled: boolean;
  /** HH:MM, the morning summary */
  morning: string;
  /** HH:MM, the evening heads-up */
  evening: string;
}

export const defaultNotify: NotifySettings = { enabled: false, morning: "08:00", evening: "19:00" };

export const MAX_MEMORY_NOTES = 20;
export const MAX_NOTE_LENGTH = 200;

export interface GlobalTask {
  id: string;
  title: string;
  recurrence: Recurrence;
  baseType: TrackingType;
  expiresAt?: string | undefined; // ISO date, optional for "Once"
  isGloballyCompleted: boolean;
  history: HistoryEntry[];
  parentId?: string | null;
  weeklyGoal?: WeeklyGoal | null;
  /** Created by the calendar auto-plan, not by the user. */
  auto?: "event" | "study";
}

export interface DailyTask {
  id: string;
  globalTaskId: string;
  trackingType: TrackingType;
  targetValue: number;
  currentValue: number;
  status: "Doing" | "Done";
  timerStartTime?: number | null;
}

/** YYYY-MM-DD in local time (toISOString would give the UTC date). */
export function localDate(d = new Date()): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

const uid = () => Math.random().toString(36).slice(2, 10);

/** "2026-10-5" and "2026-10-05" both become 20261005. */
function dayNumber(d: string): number {
  const [y = 0, m = 0, day = 0] = d.split("-").map(Number);
  return y * 10000 + m * 100 + day;
}

/** The "logical day" key: a day starts at 04:00 local time. */
export function dayKey(d = new Date()): string {
  const shifted = new Date(d.getTime() - 4 * 60 * 60 * 1000);
  return `${shifted.getFullYear()}-${shifted.getMonth() + 1}-${shifted.getDate()}`;
}

/** Day keys for today and the previous two days (editable window). */
export function recentDayKeys(): string[] {
  const now = Date.now();
  return [0, 1, 2].map((i) => dayKey(new Date(now - i * 864e5)));
}

interface State {
  globalTasks: GlobalTask[];
  dailyTasks: DailyTask[];
  lastResetDate: string;
  /** Short notes the user wants Gemini to remember. Sent with every message, so kept small. */
  memory: string[];
  /** Calendar events the auto-plan already handled, so deleting a task does not bring it back. */
  autoHandled: string[];
  autoplan: AutoPlanSettings;
  notify: NotifySettings;
  setNotify: (updates: Partial<NotifySettings>) => void;
  addMemory: (note: string) => void;
  removeMemory: (note: string) => void;
  markHandled: (keys: string[]) => void;
  setAutoplan: (updates: Partial<AutoPlanSettings>) => void;
  /** Returns the id of the new task. */
  addGlobalTask: (t: Omit<GlobalTask, "id" | "isGloballyCompleted" | "history">) => string;
  updateGlobalTask: (id: string, updates: Partial<GlobalTask>) => void;
  removeGlobalTask: (id: string) => void;
  completeGlobalTask: (id: string) => void;
  moveGlobalTask: (id: string, direction: -1 | 1) => void;
  addToMyDay: (globalTaskId: string, trackingType: TrackingType, targetValue: number) => void;
  /** `at` is when the value was typed; a running timer restarts from it. */
  setDailyProgress: (id: string, value: number, at?: number) => void;
  toggleDailyDone: (id: string) => void;
  removeDailyTask: (id: string) => void;
  startTimer: (id: string) => void;
  stopTimer: (id: string) => void;
  updateHistoryEntry: (globalTaskId: string, entryId: string, amount: number) => void;
  removeHistoryEntry: (globalTaskId: string, entryId: string) => void;
  /** Sets the logged amount for one past day (0 clears it). `date` is a YYYY-M-D day key. */
  setHistoryForDay: (globalTaskId: string, date: string, amount: number) => void;
  checkReset: () => void;
  /** Back to an empty app (used when a different sync account takes over the device). */
  resetData: () => void;
}

const seedGlobal: GlobalTask[] = [
  {
    id: uid(),
    title: "Ler Hábitos Atômicos",
    recurrence: "Once",
    baseType: "Time",
    expiresAt: localDate(new Date(Date.now() + 3 * 864e5)),
    isGloballyCompleted: false,
    history: [],
    parentId: null,
  },
  {
    id: uid(),
    title: "Organizar documentos do imposto",
    recurrence: "Once",
    baseType: "Simple",
    expiresAt: localDate(new Date(Date.now() + 10 * 864e5)),
    isGloballyCompleted: false,
    history: [],
    parentId: null,
  },
  {
    id: uid(),
    title: "Foco profundo",
    recurrence: "Repetitive",
    baseType: "Time",
    isGloballyCompleted: false,
    history: [],
    parentId: null,
  },
  {
    id: uid(),
    title: "Flexões",
    recurrence: "Repetitive",
    baseType: "Count",
    isGloballyCompleted: false,
    history: [],
    parentId: null,
  },
  {
    id: uid(),
    title: "Arrumar a cama",
    recurrence: "Repetitive",
    baseType: "Simple",
    isGloballyCompleted: false,
    history: [],
    parentId: null,
  },
];

/** The moment the logical day containing `t` ends (the next 04:00 local time). */
export function dayEnd(t: number): number {
  const end = new Date(t);
  end.setHours(4, 0, 0, 0);
  if (end.getTime() <= t) end.setDate(end.getDate() + 1);
  return end.getTime();
}

/** Splits a timer run into the minutes that belong to each logical day. */
export function splitByDay(from: number, to: number): { date: string; minutes: number }[] {
  const parts: { date: string; minutes: number }[] = [];
  for (let start = from; start < to;) {
    const end = Math.min(to, dayEnd(start));
    parts.push({ date: dayKey(new Date(start)), minutes: (end - start) / 60000 });
    start = end;
  }
  return parts;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Saves a timer that was still running when the day changed: each day gets the time that was
 * actually spent in it, including what had already been logged on the day being closed.
 */
function foldTimer(tasks: GlobalTask[], daily: DailyTask, closedDay: string, now: number) {
  if (!daily.timerStartTime) return tasks;
  let result = tasks;
  let total = daily.currentValue;
  for (const part of splitByDay(daily.timerStartTime, now)) {
    total += part.minutes;
    const already = part.date === closedDay ? daily.currentValue : 0;
    result = writeHistory(
      result,
      daily.globalTaskId,
      daily.id,
      round2(already + part.minutes),
      part.date,
    );
  }
  return result.map((g) =>
    g.id === daily.globalTaskId && g.recurrence === "Once" && total >= daily.targetValue
      ? { ...g, isGloballyCompleted: true }
      : g,
  );
}

/** Upserts the history entry of one day for a daily task on its global task. */
function writeHistory(
  tasks: GlobalTask[],
  globalTaskId: string,
  dailyTaskId: string,
  amount: number,
  date: string = dayKey(),
): GlobalTask[] {
  return tasks.map((g) => {
    if (g.id !== globalTaskId) return g;
    const index = g.history.findIndex((e) => e.dailyTaskId === dailyTaskId && e.date === date);
    if (amount <= 0) {
      return index < 0 ? g : { ...g, history: g.history.filter((_, i) => i !== index) };
    }
    if (index < 0) {
      return {
        ...g,
        history: [...g.history, { id: uid(), date, amountLogged: amount, dailyTaskId }],
      };
    }
    return {
      ...g,
      history: g.history.map((e, i) => (i === index ? { ...e, amountLogged: amount } : e)),
    };
  });
}

export const useStore = create<State>()(
  persist(
    (set, get) => ({
      globalTasks: seedGlobal,
      dailyTasks: [],
      lastResetDate: dayKey(),
      memory: [],
      autoHandled: [],
      autoplan: defaultAutoplan,
      notify: defaultNotify,

      setNotify: (updates) => set((s) => ({ notify: { ...s.notify, ...updates } })),

      addMemory: (note) => {
        const text = note.trim().slice(0, MAX_NOTE_LENGTH);
        if (!text) return;
        set((s) => {
          if (s.memory.some((m) => m.toLowerCase() === text.toLowerCase())) return s;
          return { memory: [...s.memory, text].slice(-MAX_MEMORY_NOTES) };
        });
      },

      removeMemory: (note) =>
        set((s) => ({
          memory: s.memory.filter((m) => m.toLowerCase() !== note.trim().toLowerCase()),
        })),

      markHandled: (keys) =>
        set((s) => ({
          autoHandled: [...new Set([...s.autoHandled, ...keys])].slice(-600),
        })),

      setAutoplan: (updates) => set((s) => ({ autoplan: { ...s.autoplan, ...updates } })),

      addGlobalTask: (t) => {
        const id = uid();
        set((s) => ({
          globalTasks: [
            ...s.globalTasks,
            { parentId: null, ...t, id, isGloballyCompleted: false, history: [] },
          ],
        }));
        return id;
      },

      updateGlobalTask: (id, updates) =>
        set((s) => ({
          globalTasks: s.globalTasks.map((g) => (g.id === id ? { ...g, ...updates } : g)),
        })),

      removeGlobalTask: (id) =>
        set((s) => {
          const ids = new Set([
            id,
            ...s.globalTasks.filter((g) => g.parentId === id).map((g) => g.id),
          ]);
          return {
            globalTasks: s.globalTasks.filter((g) => !ids.has(g.id)),
            dailyTasks: s.dailyTasks.filter((d) => !ids.has(d.globalTaskId)),
          };
        }),

      completeGlobalTask: (id) =>
        set((s) => ({
          globalTasks: s.globalTasks.map((g) =>
            g.id === id ? { ...g, isGloballyCompleted: true } : g,
          ),
        })),

      moveGlobalTask: (id, direction) =>
        set((s) => {
          const tasks = [...s.globalTasks];
          const index = tasks.findIndex((g) => g.id === id);
          if (index < 0) return s;
          const self = tasks[index]!;
          const isSibling = (g: GlobalTask) =>
            g.recurrence === self.recurrence &&
            (g.parentId ?? null) === (self.parentId ?? null) &&
            !g.isGloballyCompleted;
          let target = -1;
          if (direction === -1) {
            for (let i = index - 1; i >= 0; i--)
              if (isSibling(tasks[i]!)) {
                target = i;
                break;
              }
          } else {
            for (let i = index + 1; i < tasks.length; i++)
              if (isSibling(tasks[i]!)) {
                target = i;
                break;
              }
          }
          if (target < 0) return s;
          [tasks[index], tasks[target]] = [tasks[target]!, tasks[index]!];
          return { globalTasks: tasks };
        }),

      addToMyDay: (globalTaskId, trackingType, targetValue) =>
        set((s) => {
          if (s.dailyTasks.some((d) => d.globalTaskId === globalTaskId)) return s;
          return {
            dailyTasks: [
              ...s.dailyTasks,
              {
                id: uid(),
                globalTaskId,
                trackingType,
                // 0h 0m is allowed: it counts as a one-minute target.
                targetValue: trackingType === "Simple" ? 1 : Math.max(1, targetValue),
                currentValue: 0,
                status: "Doing",
                timerStartTime: null,
              },
            ],
          };
        }),

      setDailyProgress: (id, value, at = Date.now()) => {
        if (!Number.isFinite(value) || value < 0) return;
        set((s) => {
          const daily = s.dailyTasks.find((d) => d.id === id);
          if (!daily || daily.trackingType === "Simple") return s;
          const done = value >= daily.targetValue;
          const global = s.globalTasks.find((g) => g.id === daily.globalTaskId);
          let globalTasks = writeHistory(s.globalTasks, daily.globalTaskId, daily.id, value);
          if (global?.recurrence === "Once") {
            globalTasks = globalTasks.map((g) =>
              g.id === global.id ? { ...g, isGloballyCompleted: done } : g,
            );
          }
          return {
            dailyTasks: s.dailyTasks.map((d) =>
              d.id === id
                ? {
                    ...d,
                    currentValue: value,
                    status: done ? "Done" : "Doing",
                    // The typed value already includes the running time: count on from here.
                    timerStartTime: d.timerStartTime ? at : null,
                  }
                : d,
            ),
            globalTasks,
          };
        });
      },

      toggleDailyDone: (id) =>
        set((s) => {
          const daily = s.dailyTasks.find((d) => d.id === id);
          if (!daily || daily.trackingType !== "Simple") return s;
          const wasDone = daily.status === "Done";
          const global = s.globalTasks.find((g) => g.id === daily.globalTaskId);
          let globalTasks = writeHistory(
            s.globalTasks,
            daily.globalTaskId,
            daily.id,
            wasDone ? 0 : 1,
          );
          if (global?.recurrence === "Once") {
            globalTasks = globalTasks.map((g) =>
              g.id === global.id ? { ...g, isGloballyCompleted: !wasDone } : g,
            );
          }
          return {
            dailyTasks: s.dailyTasks.map((d) =>
              d.id === id
                ? {
                    ...d,
                    status: wasDone ? "Doing" : "Done",
                    currentValue: wasDone ? 0 : d.targetValue,
                  }
                : d,
            ),
            globalTasks,
          };
        }),

      removeDailyTask: (id) => {
        // Keep the time of a timer that is still running.
        if (get().dailyTasks.find((d) => d.id === id)?.timerStartTime) get().stopTimer(id);
        set((s) => ({ dailyTasks: s.dailyTasks.filter((d) => d.id !== id) }));
      },

      startTimer: (id) =>
        set((s) => ({
          dailyTasks: s.dailyTasks.map((d) =>
            d.id === id ? { ...d, timerStartTime: Date.now() } : d,
          ),
        })),

      stopTimer: (id) => {
        // Past 04:00 the running time belongs to the day being closed: let the reset handle it.
        if (get().lastResetDate !== dayKey()) return get().checkReset();
        const daily = get().dailyTasks.find((d) => d.id === id);
        if (!daily?.timerStartTime) return;
        const elapsed = (Date.now() - daily.timerStartTime) / 60000;
        set((s) => ({
          dailyTasks: s.dailyTasks.map((d) => (d.id === id ? { ...d, timerStartTime: null } : d)),
        }));
        get().setDailyProgress(id, Math.round((daily.currentValue + elapsed) * 100) / 100);
      },

      updateHistoryEntry: (globalTaskId, entryId, amount) =>
        set((s) => ({
          globalTasks: s.globalTasks.map((g) =>
            g.id === globalTaskId
              ? {
                  ...g,
                  history: g.history.map((e) =>
                    e.id === entryId ? { ...e, amountLogged: Math.max(0, amount) } : e,
                  ),
                }
              : g,
          ),
        })),

      removeHistoryEntry: (globalTaskId, entryId) =>
        set((s) => ({
          globalTasks: s.globalTasks.map((g) =>
            g.id === globalTaskId
              ? { ...g, history: g.history.filter((e) => e.id !== entryId) }
              : g,
          ),
        })),

      setHistoryForDay: (globalTaskId, date, amount) =>
        set((s) => ({
          globalTasks: s.globalTasks.map((g) => {
            if (g.id !== globalTaskId) return g;
            const n = dayNumber(date);
            const existing = g.history.find((e) => dayNumber(e.date) === n);
            const rest = g.history.filter((e) => dayNumber(e.date) !== n);
            if (!Number.isFinite(amount) || amount <= 0) return { ...g, history: rest };
            const entry: HistoryEntry = existing
              ? { ...existing, amountLogged: amount }
              : { id: uid(), date, amountLogged: amount };
            return { ...g, history: [...rest, entry] };
          }),
        })),

      checkReset: () => {
        const { lastResetDate, dailyTasks, globalTasks } = get();
        if (lastResetDate === dayKey()) return;
        const now = Date.now();
        set({
          globalTasks: dailyTasks.reduce(
            (tasks, daily) => foldTimer(tasks, daily, lastResetDate, now),
            globalTasks,
          ),
          dailyTasks: [],
          lastResetDate: dayKey(),
        });
      },

      resetData: () =>
        set({
          globalTasks: [],
          dailyTasks: [],
          memory: [],
          autoHandled: [],
          autoplan: defaultAutoplan,
          notify: defaultNotify,
          lastResetDate: dayKey(),
        }),
    }),
    {
      name: "tweek-todo-v1",
      version: 3,
      migrate: (persisted) => {
        const saved = persisted as Partial<State> | undefined;
        return {
          ...saved,
          globalTasks: (saved?.globalTasks ?? seedGlobal).map((task) => ({
            ...task,
            parentId: task.parentId ?? null,
            history: (Array.isArray(task.history) ? task.history : []).map((entry) => ({
              ...entry,
              id: entry.id ?? uid(),
            })),
          })),
          memory: Array.isArray(saved?.memory) ? saved.memory : [],
          autoHandled: Array.isArray(saved?.autoHandled) ? saved.autoHandled : [],
          autoplan: { ...defaultAutoplan, ...(saved?.autoplan ?? {}) },
          notify: { ...defaultNotify, ...(saved?.notify ?? {}) },
          dailyTasks: (saved?.dailyTasks ?? []).map((d) => ({
            ...d,
            timerStartTime: d.timerStartTime ?? null,
          })),
        } as State;
      },
    },
  ),
);

export function formatMinutes(mins: number) {
  const total = Math.round(mins);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h && m) return `${h}h ${m}m`;
  if (h) return `${h}h`;
  return `${m}m`;
}

/** All history of a task, including its subtasks. */
export function aggregatedHistory(task: GlobalTask, all: GlobalTask[]): HistoryEntry[] {
  const children = all.filter((g) => g.parentId === task.id);
  return [...task.history, ...children.flatMap((c) => c.history)];
}
