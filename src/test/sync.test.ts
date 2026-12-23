import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const data = new Map<string, string>();
const storage = {
  getItem: (k: string) => data.get(k) ?? null,
  setItem: (k: string, v: string) => void data.set(k, v),
  removeItem: (k: string) => void data.delete(k),
};
vi.stubGlobal("localStorage", storage);
// The persisted store looks for window.localStorage.
vi.stubGlobal("window", { localStorage: storage, dispatchEvent: () => true });

const { useStore } = await import("@/lib/store");
const sync = await import("@/lib/sync");

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const session = (userId: string, expiresAt = Date.now() / 1000 + 3600) =>
  data.set(
    "doto-sync-session",
    JSON.stringify({ accessToken: "a", refreshToken: "r", expiresAt, userId, email: "x@y.z" }),
  );
const titles = () => useStore.getState().globalTasks.map((g) => g.title);
const addTask = (title: string) =>
  useStore.getState().addGlobalTask({ title, recurrence: "Once", baseType: "Simple" });

beforeEach(() => {
  data.clear();
  data.set("doto-sync-config", JSON.stringify({ url: "https://db.example", anonKey: "k" }));
  useStore.getState().resetData();
});
afterEach(() => vi.restoreAllMocks());

describe("cloud sync", () => {
  it("stays signed in when the token refresh fails offline", async () => {
    session("u1", 0);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(new TypeError("offline"));
    await sync.syncNow();
    expect(sync.getSession()).not.toBeNull();
    expect(sync.getStatus().status).toBe("error");
  });

  it("signs out when the refresh token is rejected", async () => {
    session("u1", 0);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(json({ msg: "invalid" }, 400));
    await sync.syncNow();
    expect(sync.getSession()).toBeNull();
  });

  it("keeps a copy of local data before the first download", async () => {
    session("u1");
    addTask("local");
    const remote = { state: { globalTasks: [], dailyTasks: [] }, version: 3 };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      json([{ data: remote, updated_at: new Date().toISOString() }]),
    );
    await sync.syncNow();
    expect(data.get(sync.PRE_SYNC_BACKUP_KEY)).toContain("local");
    expect(titles()).toEqual([]);
  });

  it("never uploads one account's data into another", async () => {
    session("u2");
    data.set("doto-sync-meta", JSON.stringify({ userId: "u1", localChanged: 9, remoteSeen: 5 }));
    addTask("from u1");
    const sent: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (_url, init) => {
      if (init?.method !== "POST") return json([]);
      sent.push(String(init.body));
      return json({}, 201);
    });
    await sync.syncNow();
    expect(sent.join()).not.toContain("from u1");
    expect(data.get(sync.PRE_SYNC_BACKUP_KEY)).toContain("from u1");
  });
});
