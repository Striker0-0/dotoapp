import { type DailyTask, type GlobalTask } from "@/lib/store";
import { loadEvents, type CalendarEvent } from "@/lib/calendar";
import { timeText } from "@/lib/planning";
import { normDate } from "@/lib/stats";
import { ChatTurn, partImages, Proposal, Attachment, Part, emptyProposal } from "./types";
import { calendarArgs, handleCall } from "./actions";
import { Speed, MODEL_ORDER } from "./settings";
import { buildPayload } from "./payload";
import { generate } from "./client";

const MAX_SENT_TURNS = 16;

const isPrompt = (t: ChatTurn) => t.role === "user" && !t.parts.some((p) => p["functionResponse"]);

/**
 * Trims what is sent to Gemini (the on-screen chat stays complete): only the
 * last few turns, starting at a real user message, and photos/PDFs only from
 * the most recent message that had them.
 */
export function forRequest(history: ChatTurn[]): ChatTurn[] {
  let start = Math.max(0, history.length - MAX_SENT_TURNS);
  while (start < history.length && !isPrompt(history[start] as ChatTurn)) start++;
  const window = history.slice(start);

  let lastWithMedia = -1;
  window.forEach((t, i) => {
    if (isPrompt(t) && partImages(t.parts).length > 0) lastWithMedia = i;
  });

  return window.map((t, i) => {
    if (i === lastWithMedia || !isPrompt(t) || partImages(t.parts).length === 0) return t;
    return {
      ...t,
      parts: t.parts.map((p) =>
        p["inlineData"] ? { text: "[earlier attachment omitted to save tokens]" } : p,
      ),
    };
  });
}

/** Calendar lookup for the model. Only runs when it asks, so it costs nothing otherwise. */
async function calendarTool(args: unknown): Promise<Record<string, unknown> | string> {
  const r = calendarArgs.safeParse(args);
  if (!r.success) return "error: invalid arguments";
  const from = normDate(r.data.from);
  const to = normDate(r.data.to);
  if (!from || !to) return "error: dates must be YYYY-MM-DD";
  if (from > to) return "error: from is after to";
  if (Math.round((Date.parse(to) - Date.parse(from)) / 864e5) > 62) {
    return "error: ask for at most 62 days at a time";
  }
  let events: CalendarEvent[];
  try {
    events = await loadEvents(from, to);
  } catch (e) {
    return `error: ${e instanceof Error ? e.message : "no calendar available"}`;
  }
  return {
    from,
    to,
    count: events.length,
    events: events.slice(0, 80).map((e) => ({
      title: e.title,
      date: e.date,
      ...(e.allDay ? { allDay: true } : { time: timeText(e) }),
    })),
    ...(events.length > 80 ? { truncated: true } : {}),
  };
}

export interface ChatResult {
  history: ChatTurn[];
  proposal: Proposal;
  /** Model that produced the last answer. */
  model: string;
  /** Total time for the whole send, in milliseconds. */
  ms: number;
  /** How many model calls it took (more than 1 when tools were used or it retried models). */
  calls: number;
}

/**
 * Sends one user message (text + attachments), runs any tool calls, and
 * returns the new history plus the task changes Gemini proposed.
 */
export async function sendChat(opts: {
  apiKey: string;
  history: ChatTurn[];
  text: string;
  attachments: Attachment[];
  globalTasks: GlobalTask[];
  dailyTasks: DailyTask[];
  memory?: string[];
  speed?: Speed;
  signal?: AbortSignal;
  onStatus?: (message: string) => void;
}): Promise<ChatResult> {
  const memory = opts.memory ?? [];
  const started = Date.now();
  const models = MODEL_ORDER[opts.speed ?? "smart"];
  const userParts: Part[] = [
    ...opts.attachments.map((a) => ({ inlineData: { mimeType: a.mimeType, data: a.data } })),
  ];
  if (opts.text.trim()) userParts.push({ text: opts.text.trim() });

  const context = JSON.stringify(buildPayload(opts.globalTasks, opts.dailyTasks, memory));
  const open = new Map(
    opts.globalTasks.filter((g) => !g.isGloballyCompleted).map((g) => [g.id, g] as const),
  );
  const planned = new Set(opts.dailyTasks.map((d) => d.globalTaskId));
  const dailyByTask = new Map(opts.dailyTasks.map((d) => [d.globalTaskId, d.id] as const));
  const proposal = emptyProposal();

  let history: ChatTurn[] = [...opts.history, { role: "user", parts: userParts }];
  let model: string = models[0] ?? "";
  let callCount = 0;
  for (let round = 0; round < 5; round++) {
    callCount++;
    const out = await generate(
      opts.apiKey,
      forRequest(history),
      context,
      models,
      opts.signal,
      opts.onStatus,
    );
    const parts = out.parts;
    model = out.model;
    history = [...history, { role: "model", parts }];

    const calls = parts.filter((p) => p["functionCall"]);
    if (calls.length === 0) break;

    const responses: Part[] = await Promise.all(
      calls.map(async (p) => {
        const call = p["functionCall"] as { name?: string; args?: unknown };
        const name = call.name ?? "";
        const out =
          name === "get_calendar_events"
            ? await calendarTool(call.args)
            : handleCall(
                name,
                call.args,
                open,
                planned,
                proposal,
                dailyByTask,
                opts.globalTasks,
                memory,
              );
        return {
          functionResponse: {
            name,
            response: typeof out === "string" ? { result: out } : out,
          },
        };
      }),
    );
    history = [...history, { role: "user", parts: responses }];
    opts.onStatus?.("Consultando suas tarefas…");
  }
  return { history, proposal, model, ms: Date.now() - started, calls: callCount };
}
