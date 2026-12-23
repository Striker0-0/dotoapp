import { SYSTEM_PROMPT, TOOLS } from "./prompt";
import { ChatTurn, Part } from "./types";
import { endpoint } from "./settings";

function extractError(body: unknown, status: number): string {
  if (body && typeof body === "object" && "error" in body) {
    const err = (body as { error?: { message?: string } }).error;
    if (err?.message) return err.message;
  }
  return `O pedido ao Gemini falhou (${status})`;
}

class GeminiHttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Busy or rate-limited: worth retrying or switching model. */
const isBusy = (e: unknown) =>
  e instanceof GeminiHttpError && [429, 500, 503, 504].includes(e.status);

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface CallConfig {
  system: string;
  tools: boolean;
  maxOutputTokens?: number;
}

const CHAT_CONFIG: CallConfig = { system: SYSTEM_PROMPT, tools: true };

async function callModel(
  model: string,
  apiKey: string,
  history: ChatTurn[],
  context: string,
  cfg: CallConfig,
  signal?: AbortSignal,
): Promise<Part[]> {
  // No timeout: the user can press Stop.
  const res = await fetch(endpoint(model), {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
    ...(signal ? { signal } : {}),
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: `${cfg.system}\n\nCurrent data:\n${context}` }] },
      contents: history,
      ...(cfg.tools ? { tools: TOOLS } : {}),
      generationConfig: {
        // Default is "high", which is slow for chat. "minimal" is not supported on 3.8.
        // Flash-Lite already thinks little, so it gets no override.
        ...(model.includes("lite") ? {} : { thinkingConfig: { thinkingLevel: "low" } }),
        ...(cfg.maxOutputTokens ? { maxOutputTokens: cfg.maxOutputTokens } : {}),
      },
    }),
  });
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) throw new GeminiHttpError(res.status, extractError(body, res.status));

  const data = body as {
    promptFeedback?: { blockReason?: string };
    candidates?: { finishReason?: string; content?: { parts?: Part[] } }[];
  } | null;

  if (data?.promptFeedback?.blockReason) {
    throw new Error(`O Gemini bloqueou o pedido (${data.promptFeedback.blockReason}).`);
  }
  const candidate = data?.candidates?.[0];
  const parts = candidate?.content?.parts;
  if (!parts || parts.length === 0) {
    throw new Error(
      `O Gemini devolveu uma resposta vazia${candidate?.finishReason ? ` (${candidate.finishReason})` : ""}.`,
    );
  }
  return parts;
}

export async function generate(
  apiKey: string,
  history: ChatTurn[],
  context: string,
  models: readonly string[],
  signal?: AbortSignal,
  onStatus?: (message: string) => void,
  cfg: CallConfig = CHAT_CONFIG,
): Promise<{ parts: Part[]; model: string }> {
  let lastError: unknown;
  for (const [i, model] of models.entries()) {
    if (i > 0) onStatus?.(`Ocupado, tentando ${model}…`);
    // One retry per model when it is just busy.
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        return { parts: await callModel(model, apiKey, history, context, cfg, signal), model };
      } catch (e) {
        if (!isBusy(e)) throw e;
        lastError = e;
        if (signal?.aborted) throw e;
        // 429 means this model's quota: switching model helps, waiting does not.
        if ((e as GeminiHttpError).status === 429) break;
        if (attempt === 0) {
          onStatus?.("Gemini ocupado, tentando de novo…");
          await sleep(1500);
        }
      }
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new Error("O Gemini está ocupado. Tente de novo em instantes.");
}
