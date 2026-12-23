import { z } from "zod";
import { formatMinutes, type GlobalTask, type WeeklyGoal } from "@/lib/store";
import {
  dailyTotals,
  goalLabel,
  mergeTotals,
  normDate,
  round2,
  sumRange,
  weekProgress,
} from "@/lib/stats";
import { loggedArgs, goalProgressArgs } from "./actions";
import { UNIT } from "./payload";

const daysBetween = (from: string, to: string) =>
  Math.round(
    (new Date(`${to}T12:00:00`).getTime() - new Date(`${from}T12:00:00`).getTime()) / 864e5,
  ) + 1;

function matchTasks(all: GlobalTask[], query?: string, taskId?: string): GlobalTask[] {
  const q = query?.trim().toLowerCase() ?? "";
  if (!q && !taskId) return [];
  return all.filter((g) => g.id === taskId || (q !== "" && g.title.toLowerCase().includes(q)));
}

/** Sums history between two dates. Done in code, not by the model. */
export function loggedTime(
  args: z.infer<typeof loggedArgs>,
  all: GlobalTask[],
): Record<string, unknown> | string {
  const from = normDate(args.from);
  const to = normDate(args.to);
  if (!from || !to) return "error: dates must be YYYY-MM-DD";
  if (from > to) return "error: from is after to";

  const everything = !args.query?.trim() && !args.taskId;
  const matched = everything ? all : matchTasks(all, args.query, args.taskId);
  if (matched.length === 0) return "error: no task matches";

  // A matched parent also brings its subtasks. Each task counts only its own history.
  const rows = new Map<string, GlobalTask>();
  for (const g of matched) {
    rows.set(g.id, g);
    for (const c of all) if (c.parentId === g.id) rows.set(c.id, c);
  }

  const showDays = daysBetween(from, to) <= 62;
  const breakdown = (totals: Map<string, number>) => {
    if (showDays) {
      return {
        perDay: [...totals.entries()]
          .filter(([d, v]) => d >= from && d <= to && v > 0)
          .sort((a, b) => (a[0] < b[0] ? -1 : 1))
          .map(([date, amount]) => ({ date, amount })),
      };
    }
    const months = new Map<string, number>();
    for (const [d, v] of totals) {
      if (d < from || d > to || v <= 0) continue;
      const k = d.slice(0, 7);
      months.set(k, round2((months.get(k) ?? 0) + v));
    }
    return {
      perMonth: [...months.entries()]
        .sort((a, b) => (a[0] < b[0] ? -1 : 1))
        .map(([month, amount]) => ({ month, amount })),
    };
  };

  const reports = [...rows.values()]
    .map((g) => {
      const totals = dailyTotals(g.history);
      const { amount, days } = sumRange(totals, from, to);
      return {
        taskId: g.id,
        title: g.title,
        unit: UNIT[g.baseType],
        total: amount,
        ...(g.baseType === "Time" ? { totalText: formatMinutes(amount) } : {}),
        daysWithEntries: days,
        ...breakdown(totals),
        completed: g.isGloballyCompleted,
      };
    })
    // When totalling everything, leave out tasks with nothing in the range.
    .filter((t) => !everything || t.total > 0);

  const timeRows = [...rows.values()].filter((g) => g.baseType === "Time");
  const timeTotals = mergeTotals(timeRows.map((g) => dailyTotals(g.history)));
  const timeSum = sumRange(timeTotals, from, to);

  return {
    from,
    to,
    note: "A day starts at 04:00 local time. Entries only exist for days something was logged.",
    tasks: reports.slice(0, 40),
    ...(reports.length > 40 ? { truncated: true, tasksTotal: reports.length } : {}),
    ...(timeRows.length > 0
      ? {
          timeTotal: {
            minutes: timeSum.amount,
            text: formatMinutes(timeSum.amount),
            activeDays: timeSum.days,
            ...breakdown(timeTotals),
          },
        }
      : {}),
  };
}

export function goalProgressReport(
  args: z.infer<typeof goalProgressArgs>,
  all: GlobalTask[],
): Record<string, unknown> | string {
  const weeks = Math.min(26, Math.max(1, Math.round(args.weeks ?? 4)));
  const everything = !args.query?.trim() && !args.taskId;
  const pool = (everything ? all : matchTasks(all, args.query, args.taskId)).filter(
    (g) => g.weeklyGoal && !g.isGloballyCompleted,
  );
  if (pool.length === 0) return "error: no matching task has a weekly goal";

  return {
    note: "Weeks run Monday to Sunday. The current week is still in progress. Weeks before a task existed count as not met.",
    tasks: pool.slice(0, 30).map((g) => {
      const goal = g.weeklyGoal as WeeklyGoal;
      const list = Array.from({ length: weeks }, (_, i) => weekProgress(g, weeks - 1 - i));
      const finished = list.slice(0, -1);
      return {
        taskId: g.id,
        title: g.title,
        goal: goalLabel(goal, g.baseType),
        goalKind: goal.kind,
        goalTarget: goal.target,
        weeks: list.map((w, i) => ({
          start: w.start,
          end: w.end,
          days: w.days,
          amount: w.amount,
          met: w.met,
          current: i === list.length - 1,
        })),
        finishedWeeks: finished.length,
        finishedWeeksMet: finished.filter((w) => w.met).length,
      };
    }),
  };
}
