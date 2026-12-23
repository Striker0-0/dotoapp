import { useStore } from "@/lib/store";

/**
 * Cloud sync through Supabase (plain fetch, no extra package).
 * The whole app state is stored as one JSON row per user. Newest write wins.
 * Project URL and anon key come from VITE_SUPABASE_URL / VITE_SUPABASE_ANON_KEY,
 * or are typed once in Ajustes and kept on the device.
 */

const STATE_KEY = "tweek-todo-v1";
const CONFIG_KEY = "doto-sync-config";
const SESSION_KEY = "doto-sync-session";
const META_KEY = "doto-sync-meta";
/** Copy of this device's data taken just before the cloud replaced it. */
export const PRE_SYNC_BACKUP_KEY = "doto-pre-sync-backup";
export const SYNC_EVENT = "doto-sync-status";

export interface SyncConfig {
  url: string;
  anonKey: string;
}

interface Session {
  accessToken: string;
  refreshToken: string;
  expiresAt: number; // epoch seconds
  userId: string;
  email: string;
}

interface Meta {
  /** Epoch ms of the last change made on this device. */
  localChanged: number;
  /** Epoch ms of the remote row we last pulled or pushed. */
  remoteSeen: number;
  /** Account the data on this device belongs to. */
  userId?: string;
}

export type SyncStatus = "off" | "idle" | "syncing" | "error";

let status: SyncStatus = "off";
let lastError = "";
let applyingRemote = false;

function ls(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readJson<T>(key: string): T | null {
  try {
    const raw = ls()?.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    ls()?.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: sync just stays off */
  }
}

function setStatus(next: SyncStatus, error = "") {
  status = next;
  lastError = error;
  if (typeof window !== "undefined") window.dispatchEvent(new Event(SYNC_EVENT));
}

export function getStatus() {
  return { status, error: lastError };
}

export function getConfig(): SyncConfig | null {
  const env = import.meta.env as Record<string, string | undefined>;
  if (env["VITE_SUPABASE_URL"] && env["VITE_SUPABASE_ANON_KEY"]) {
    return {
      url: env["VITE_SUPABASE_URL"].replace(/\/$/, ""),
      anonKey: env["VITE_SUPABASE_ANON_KEY"],
    };
  }
  const saved = readJson<SyncConfig>(CONFIG_KEY);
  return saved?.url && saved.anonKey ? { ...saved, url: saved.url.replace(/\/$/, "") } : null;
}

export function configFromEnv() {
  const env = import.meta.env as Record<string, string | undefined>;
  return Boolean(env["VITE_SUPABASE_URL"] && env["VITE_SUPABASE_ANON_KEY"]);
}

export function saveConfig(config: SyncConfig) {
  writeJson(CONFIG_KEY, {
    url: config.url.trim().replace(/\/$/, ""),
    anonKey: config.anonKey.trim(),
  });
}

export function getSession(): Session | null {
  return readJson<Session>(SESSION_KEY);
}

function getMeta(): Meta {
  return readJson<Meta>(META_KEY) ?? { localChanged: 0, remoteSeen: 0 };
}

function setMeta(patch: Partial<Meta>) {
  writeJson(META_KEY, { ...getMeta(), ...patch });
}

// ---------------------------------------------------------------- auth

interface AuthResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  expires_at?: number;
  user?: { id: string; email?: string };
  error_description?: string;
  msg?: string;
  message?: string;
}

function toSession(r: AuthResponse, fallbackEmail: string): Session | null {
  if (!r.access_token || !r.refresh_token || !r.user?.id) return null;
  return {
    accessToken: r.access_token,
    refreshToken: r.refresh_token,
    expiresAt: r.expires_at ?? Math.floor(Date.now() / 1000) + (r.expires_in ?? 3600),
    userId: r.user.id,
    email: r.user.email ?? fallbackEmail,
  };
}

class AuthError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function authCall(config: SyncConfig, path: string, body: unknown): Promise<AuthResponse> {
  const res = await fetch(`${config.url}/auth/v1/${path}`, {
    method: "POST",
    headers: { apikey: config.anonKey, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as AuthResponse;
  if (!res.ok) {
    throw new AuthError(
      json.error_description || json.msg || json.message || `Erro ${res.status}`,
      res.status,
    );
  }
  return json;
}

/** Signs in, or creates the account when `create` is true. */
export async function signIn(email: string, password: string, create: boolean): Promise<string> {
  const config = getConfig();
  if (!config) throw new Error("Preencha a URL e a chave do Supabase.");
  if (create) {
    const r = await authCall(config, "signup", { email, password });
    const session = toSession(r, email);
    if (!session) {
      return "Conta criada. Confirme o e-mail (veja sua caixa de entrada) e depois entre.";
    }
    writeJson(SESSION_KEY, session);
  } else {
    const r = await authCall(config, "token?grant_type=password", { email, password });
    const session = toSession(r, email);
    if (!session) throw new Error("Não consegui entrar.");
    writeJson(SESSION_KEY, session);
  }
  startSync();
  return "";
}

export function signOut() {
  try {
    ls()?.removeItem(SESSION_KEY);
  } catch {
    /* ignore */
  }
  stopSync();
  setStatus("off");
}

async function validToken(): Promise<{ token: string; userId: string; config: SyncConfig } | null> {
  const config = getConfig();
  let session = getSession();
  if (!config || !session) return null;
  if (session.expiresAt - 60 < Date.now() / 1000) {
    try {
      const r = await authCall(config, "token?grant_type=refresh_token", {
        refresh_token: session.refreshToken,
      });
      const next = toSession(r, session.email);
      if (!next) throw new Error("Resposta de login inválida.");
      session = next;
      writeJson(SESSION_KEY, session);
    } catch (e) {
      // Only a rejected refresh token ends the session. Being offline or a server hiccup
      // keeps the user signed in; the next sync tries again.
      if (e instanceof AuthError && [400, 401, 403].includes(e.status)) {
        signOut();
        return null;
      }
      throw e;
    }
  }
  return { token: session.accessToken, userId: session.userId, config };
}

// ---------------------------------------------------------------- data

interface Row {
  data: unknown;
  updated_at: string;
}

async function rest(
  auth: { token: string; config: SyncConfig },
  path: string,
  init: RequestInit = {},
) {
  return fetch(`${auth.config.url}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: auth.config.anonKey,
      Authorization: `Bearer ${auth.token}`,
      "Content-Type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

async function fetchRemote(auth: { token: string; userId: string; config: SyncConfig }) {
  const res = await rest(auth, `app_state?user_id=eq.${auth.userId}&select=data,updated_at`);
  if (!res.ok) throw new Error(await explain(res));
  const rows = (await res.json()) as Row[];
  return rows[0] ?? null;
}

async function explain(res: Response) {
  const text = await res.text().catch(() => "");
  let detail = text.slice(0, 200);
  try {
    const j = JSON.parse(text) as { message?: string; code?: string; hint?: string };
    detail = [j.code, j.message, j.hint].filter(Boolean).join(" · ") || detail;
  } catch {
    /* not JSON: keep the raw text */
  }
  return `Erro ${res.status}${detail ? `: ${detail}` : ""}`;
}

async function push(auth: { token: string; userId: string; config: SyncConfig }) {
  const raw = ls()?.getItem(STATE_KEY);
  if (!raw) return;
  const updatedAt = Date.now();
  const res = await rest(auth, "app_state?on_conflict=user_id", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({
      user_id: auth.userId,
      data: JSON.parse(raw),
      updated_at: new Date(updatedAt).toISOString(),
    }),
  });
  if (!res.ok) throw new Error(await explain(res));
  setMeta({ remoteSeen: updatedAt, userId: auth.userId });
}

/** Keeps the current data so that a replacement by the cloud can be undone in Ajustes. */
function backupLocal() {
  const raw = ls()?.getItem(STATE_KEY);
  if (!raw) return;
  // Throws when storage is full, which aborts the replacement instead of losing data.
  ls()?.setItem(PRE_SYNC_BACKUP_KEY, raw);
}

/** Empties the device data, used when another account signs in and has nothing in the cloud. */
function clearLocal() {
  backupLocal();
  useStore.getState().resetData();
}

function applyRemote(row: Row) {
  applyingRemote = true;
  try {
    ls()?.setItem(STATE_KEY, JSON.stringify(row.data));
    void useStore.persist.rehydrate();
    setMeta({ remoteSeen: Date.parse(row.updated_at) });
  } finally {
    // rehydrate notifies subscribers asynchronously; release the flag afterwards
    setTimeout(() => {
      applyingRemote = false;
    }, 500);
  }
}

let running = false;

/** Pull if the cloud copy is newer, push if this device is. Safe to call any time. */
export async function syncNow(): Promise<void> {
  if (running) return;
  running = true;
  try {
    const auth = await validToken();
    if (!auth) return setStatus("off");
    setStatus("syncing");
    const remote = await fetchRemote(auth);
    let meta = getMeta();
    const otherAccount = meta.userId !== undefined && meta.userId !== auth.userId;
    if (otherAccount) meta = { localChanged: 0, remoteSeen: 0 };
    const remoteTime = remote ? Date.parse(remote.updated_at) : 0;
    // First time on this device: the cloud copy wins, so a fresh browser never wipes it.
    const firstContact = meta.remoteSeen === 0;
    if (otherAccount && !remote) {
      // The data here belongs to the previous account: never upload it into this one.
      applyingRemote = true;
      try {
        clearLocal();
        setMeta({ userId: auth.userId, remoteSeen: 0, localChanged: 0 });
      } finally {
        applyingRemote = false;
      }
      await push(auth);
    } else if (
      remote &&
      (firstContact || (remoteTime > meta.remoteSeen && remoteTime >= meta.localChanged))
    ) {
      if (firstContact) backupLocal();
      applyRemote(remote);
    } else if (!remote || meta.localChanged > meta.remoteSeen) {
      await push(auth);
    }
    setMeta({ userId: auth.userId });
    setStatus("idle");
  } catch (e) {
    setStatus("error", e instanceof Error ? e.message : "Falha ao sincronizar.");
  } finally {
    running = false;
  }
}

// ---------------------------------------------------------------- lifecycle

let started = false;
let unsubscribe: (() => void) | null = null;
let pushTimer: ReturnType<typeof setTimeout> | undefined;
let pollTimer: ReturnType<typeof setInterval> | undefined;
let onVisible: (() => void) | null = null;

export function startSync() {
  if (typeof window === "undefined" || started) return;
  if (!getSession() || !getConfig()) return setStatus("off");
  started = true;
  setStatus("idle");

  const listen = () => {
    if (unsubscribe || !started) return;
    unsubscribe = useStore.subscribe(() => {
      if (applyingRemote) return;
      setMeta({ localChanged: Date.now() });
      clearTimeout(pushTimer);
      pushTimer = setTimeout(() => void syncNow(), 2000);
    });
  };

  onVisible = () => {
    if (document.visibilityState === "visible") void syncNow();
  };
  document.addEventListener("visibilitychange", onVisible);
  pollTimer = setInterval(() => void syncNow(), 60 * 1000);

  // Only listen after the saved state has loaded, so start-up itself is not seen as an edit.
  const begin = () => {
    void syncNow().then(listen);
  };
  if (useStore.persist.hasHydrated()) begin();
  else useStore.persist.onFinishHydration(begin);
}

export function stopSync() {
  started = false;
  unsubscribe?.();
  unsubscribe = null;
  clearTimeout(pushTimer);
  clearInterval(pollTimer);
  if (onVisible) document.removeEventListener("visibilitychange", onVisible);
  onVisible = null;
}
