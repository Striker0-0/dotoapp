import { type GlobalTask, type TrackingType, type WeeklyGoal } from "@/lib/store";

// ---- Chat ------------------------------------------------------------------

/** A raw Gemini content part. Kept as-is so thought signatures round-trip. */
export type Part = Record<string, unknown>;

/** One entry of chat history, sent to the API verbatim. */
export interface ChatTurn {
  role: "user" | "model";
  parts: Part[];
}

export interface Attachment {
  name: string;
  mimeType: string;
  /** base64, no data: prefix */
  data: string;
}

export interface Proposal {
  myDay: { task: GlobalTask; targetValue: number }[];
  newTasks: {
    title: string;
    recurrence: "Once" | "Repetitive";
    baseType: TrackingType;
    expiresAt?: string;
    /** If set, also plan it for today with this minutes/reps target. */
    plan?: number;
  }[];
  complete: GlobalTask[];
  /** Take a task off today's plan only. The task and its history stay. */
  removeFromDay: { task: GlobalTask; dailyId: string }[];
  /** Permanent delete, including subtasks, today's entry and history. */
  deleteTasks: { task: GlobalTask; subtaskCount: number }[];
  /** Set (or clear, with null) a weekly goal. */
  setGoals: { task: GlobalTask; goal: WeeklyGoal | null }[];
  /** Set (amount > 0) or clear (0) what a task logged on a past day. */
  setLogs: { task: GlobalTask; date: string; amount: number }[];
  /** Notes to save to the memory. */
  memoryAdd: string[];
  /** Saved notes to delete. */
  memoryRemove: string[];
}

export const emptyProposal = (): Proposal => ({
  myDay: [],
  newTasks: [],
  complete: [],
  removeFromDay: [],
  deleteTasks: [],
  setGoals: [],
  setLogs: [],
  memoryAdd: [],
  memoryRemove: [],
});

export const isProposalEmpty = (p: Proposal) =>
  p.myDay.length === 0 &&
  p.newTasks.length === 0 &&
  p.complete.length === 0 &&
  p.removeFromDay.length === 0 &&
  p.deleteTasks.length === 0 &&
  p.setGoals.length === 0 &&
  p.setLogs.length === 0 &&
  p.memoryAdd.length === 0 &&
  p.memoryRemove.length === 0;

export function partText(parts: Part[]): string {
  return parts
    .filter((p) => typeof p["text"] === "string" && p["thought"] !== true)
    .map((p) => p["text"] as string)
    .join("");
}

export function partImages(parts: Part[]): { mimeType: string; data: string }[] {
  return parts.flatMap((p) => {
    const d = p["inlineData"] as { mimeType?: string; data?: string } | undefined;
    return d?.mimeType && d.data ? [{ mimeType: d.mimeType, data: d.data }] : [];
  });
}
