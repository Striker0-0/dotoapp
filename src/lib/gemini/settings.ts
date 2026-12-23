/**
 * Gemini chat helpers: API key storage, task context, multi-turn chat with
 * image/PDF input, and function calls that become proposals the user approves
 * before anything touches the store.
 */

const KEY_NAME = "doto_gemini_api_key";

/** Tried in order. Later models are used when earlier ones are busy. */
export type Speed = "smart" | "fast";

export const MODEL_ORDER: Record<Speed, readonly string[]> = {
  smart: ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite"],
  // Flash-Lite answers faster but is less careful with photos and planning.
  fast: ["gemini-3.5-flash-lite", "gemini-3.8-flash"],
};

const SPEED_KEY = "doto_gemini_speed";

export const endpoint = (model: string) =>
  `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;

// ---- API key storage -------------------------------------------------------
// localStorage is private to the app inside the Android WebView (and to the
// origin in a browser). It is not hardware-encrypted.

export function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function getSpeed(): Speed {
  return storage()?.getItem(SPEED_KEY) === "fast" ? "fast" : "smart";
}

export function saveSpeed(speed: Speed): void {
  storage()?.setItem(SPEED_KEY, speed);
}

export async function getApiKey(): Promise<string> {
  return storage()?.getItem(KEY_NAME) ?? "";
}

export async function saveApiKey(value: string): Promise<void> {
  storage()?.setItem(KEY_NAME, value.trim());
}

export async function clearApiKey(): Promise<void> {
  storage()?.removeItem(KEY_NAME);
}
