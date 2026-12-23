import { dayKey, type DailyTask, type GlobalTask, type TrackingType } from "@/lib/store";
import { weekBounds, weekProgress } from "@/lib/stats";

// ---- Payload ---------------------------------------------------------------

function localIsoDate(d = new Date()): string {
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export const UNIT: Record<TrackingType, string> = {
  Simple: "times",
  Time: "minutes",
  Count: "reps",
};

function weekSummary(g: GlobalTask) {
  const p = weekProgress(g);
  return { days: p.days, amount: p.amount, ...(p.goal ? { goalMet: p.met } : {}) };
}

export function buildPayload(
  globalTasks: GlobalTask[],
  dailyTasks: DailyTask[],
  memory: string[] = [],
) {
  const now = Date.now();
  const lastWeek = new Set([0, 1, 2, 3, 4, 5, 6].map((i) => dayKey(new Date(now - i * 864e5))));
  const titleById = new Map(globalTasks.map((g) => [g.id, g.title] as const));

  return {
    app: "dotoapp",
    today: localIsoDate(),
    note: "A day starts at 04:00 local time. Time tasks are tracked in minutes. Weeks run Monday to Sunday.",
    thisWeek: weekBounds(0),
    ...(memory.length > 0 ? { memoryNotes: memory } : {}),
    tasks: globalTasks
      .filter((g) => !g.isGloballyCompleted)
      .map((g) => ({
        id: g.id,
        title: g.title,
        recurrence: g.recurrence,
        type: g.baseType,
        unit: UNIT[g.baseType],
        dueDate: g.expiresAt ?? null,
        parentId: g.parentId ?? null,
        loggedLast7Days: Math.round(
          g.history.filter((e) => lastWeek.has(e.date)).reduce((sum, e) => sum + e.amountLogged, 0),
        ),
        weeklyGoal: g.weeklyGoal ?? null,
        ...(g.recurrence === "Repetitive" ? { thisWeekProgress: weekSummary(g) } : {}),
      })),
    myDayToday: dailyTasks.map((d) => ({
      taskId: d.globalTaskId,
      title: titleById.get(d.globalTaskId) ?? "",
      type: d.trackingType,
      target: d.targetValue,
      done: Math.round(d.currentValue * 100) / 100,
      status: d.status,
    })),
  };
}

export type GeminiPayload = ReturnType<typeof buildPayload>;
