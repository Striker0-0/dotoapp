import { z } from "zod";
import { type GlobalTask, MAX_NOTE_LENGTH, type WeeklyGoal } from "@/lib/store";
import { cleanGoal, normDate, todayYmd } from "@/lib/stats";
import { Proposal } from "./types";
import { loggedTime, goalProgressReport } from "./reports";

const addDayArgs = z.object({ taskId: z.string(), targetValue: z.number().optional() });

const addTaskArgs = z.object({
  title: z.string(),
  recurrence: z.enum(["Once", "Repetitive"]),
  baseType: z.enum(["Simple", "Time", "Count"]),
  dueDate: z.string().optional(),
  addToMyDay: z.boolean().optional(),
  targetValue: z.number().optional(),
});

const noteArgs = z.object({ note: z.string() });

export const calendarArgs = z.object({ from: z.string(), to: z.string() });

const completeArgs = z.object({ taskId: z.string() });

export const loggedArgs = z.object({
  query: z.string().optional(),
  taskId: z.string().optional(),
  from: z.string(),
  to: z.string(),
});

export const goalProgressArgs = z.object({
  query: z.string().optional(),
  taskId: z.string().optional(),
  weeks: z.number().optional(),
});

const setLogArgs = z.object({
  taskId: z.string(),
  date: z.string(),
  amount: z.number(),
});

const setGoalArgs = z.object({
  taskId: z.string(),
  kind: z.enum(["days", "amount", "none"]),
  target: z.number().optional(),
});

/** Validates one tool call against live tasks and queues it. Returns the tool result text. */
export function handleCall(
  name: string,
  args: unknown,
  open: Map<string, GlobalTask>,
  planned: Set<string>,
  proposal: Proposal,
  dailyByTask: Map<string, string>,
  allTasks: GlobalTask[],
  memory: string[],
): Record<string, unknown> | string {
  if (name === "remember") {
    const r = noteArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const note = r.data.note.trim().slice(0, MAX_NOTE_LENGTH);
    if (!note) return "error: empty note";
    if (memory.some((m) => m.toLowerCase() === note.toLowerCase())) return "skipped: already saved";
    if (!proposal.memoryAdd.includes(note)) proposal.memoryAdd.push(note);
    return "queued, waiting for user approval";
  }
  if (name === "forget") {
    const r = noteArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const found = memory.find((m) => m.toLowerCase() === r.data.note.trim().toLowerCase());
    if (!found) return "error: no saved note with that exact text";
    if (!proposal.memoryRemove.includes(found)) proposal.memoryRemove.push(found);
    return "queued, waiting for user approval";
  }
  if (name === "get_logged_time") {
    const r = loggedArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    return loggedTime(r.data, allTasks);
  }
  if (name === "get_goal_progress") {
    const r = goalProgressArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    return goalProgressReport(r.data, allTasks);
  }
  if (name === "set_logged_time") {
    const r = setLogArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const task = allTasks.find((g) => g.id === r.data.taskId);
    if (!task) return "error: unknown task id";
    if (allTasks.some((g) => g.parentId === task.id)) {
      return "error: this is a major task with subtasks; edit the subtasks";
    }
    const date = normDate(r.data.date);
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(r.data.date.trim()))
      return "error: date must be YYYY-MM-DD";
    if (date >= todayYmd())
      return "error: only past days can be edited here; today is edited in My Day";
    if (!Number.isFinite(r.data.amount) || r.data.amount < 0) return "error: invalid amount";
    const cap = task.baseType === "Time" ? 1440 : task.baseType === "Count" ? 100000 : 1;
    const amount = Math.min(cap, Math.round(r.data.amount));
    proposal.setLogs = proposal.setLogs.filter((x) => !(x.task.id === task.id && x.date === date));
    proposal.setLogs.push({ task, date, amount });
    return "queued, waiting for user approval";
  }
  if (name === "set_weekly_goal") {
    const r = setGoalArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const task = open.get(r.data.taskId);
    if (!task) return "error: unknown or completed task id";
    if (task.recurrence !== "Repetitive")
      return "error: weekly goals are only for repetitive tasks";
    if (allTasks.some((g) => g.parentId === task.id)) {
      return "error: this is a major task with subtasks; set goals on its subtasks";
    }
    let goal: WeeklyGoal | null = null;
    if (r.data.kind === "days") {
      goal = cleanGoal({ kind: "days", target: r.data.target ?? 0 }, task.baseType);
    } else if (r.data.kind === "amount") {
      goal = cleanGoal({ kind: "amount", target: r.data.target ?? 0 }, task.baseType);
    }
    if (r.data.kind !== "none" && !goal) {
      return "error: invalid goal (amount goals need a Time or Count task and a target above 0)";
    }
    proposal.setGoals = proposal.setGoals.filter((x) => x.task.id !== task.id);
    proposal.setGoals.push({ task, goal });
    return "queued, waiting for user approval";
  }
  if (name === "add_to_my_day") {
    const r = addDayArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const task = open.get(r.data.taskId);
    if (!task) return "error: unknown or completed task id";
    if (planned.has(task.id) || proposal.myDay.some((m) => m.task.id === task.id)) {
      return "skipped: already planned for today";
    }
    const target =
      task.baseType === "Simple"
        ? 1
        : Math.min(1440, Math.max(1, Math.round(r.data.targetValue ?? 30)));
    proposal.myDay.push({ task, targetValue: target });
    return "queued, waiting for user approval";
  }
  if (name === "add_task") {
    const r = addTaskArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const title = r.data.title.trim();
    if (!title) return "error: empty title";
    const entry: Proposal["newTasks"][number] = {
      title,
      recurrence: r.data.recurrence,
      baseType: r.data.baseType,
    };
    if (r.data.recurrence === "Once" && /^\d{4}-\d{2}-\d{2}$/.test(r.data.dueDate ?? "")) {
      entry.expiresAt = r.data.dueDate as string;
    }
    if (r.data.addToMyDay) {
      entry.plan =
        r.data.baseType === "Simple"
          ? 1
          : Math.min(1440, Math.max(1, Math.round(r.data.targetValue ?? 30)));
    }
    proposal.newTasks.push(entry);
    return "queued, waiting for user approval";
  }
  if (name === "complete_task") {
    const r = completeArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const task = open.get(r.data.taskId);
    if (!task) return "error: unknown or completed task id";
    if (!proposal.complete.some((t) => t.id === task.id)) proposal.complete.push(task);
    return "queued, waiting for user approval";
  }
  if (name === "remove_from_my_day") {
    const r = completeArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const task = open.get(r.data.taskId);
    const dailyId = dailyByTask.get(r.data.taskId);
    if (!task) return "error: unknown task id";
    if (!dailyId) return "skipped: not planned for today";
    if (!proposal.removeFromDay.some((x) => x.task.id === task.id)) {
      proposal.removeFromDay.push({ task, dailyId });
    }
    return "queued, waiting for user approval";
  }
  if (name === "remove_task") {
    const r = completeArgs.safeParse(args);
    if (!r.success) return "error: invalid arguments";
    const task = open.get(r.data.taskId);
    if (!task) return "error: unknown task id";
    if (!proposal.deleteTasks.some((x) => x.task.id === task.id)) {
      proposal.deleteTasks.push({
        task,
        subtaskCount: allTasks.filter((g) => g.parentId === task.id).length,
      });
    }
    return "queued, waiting for user approval to delete permanently";
  }
  return "error: unknown tool";
}
