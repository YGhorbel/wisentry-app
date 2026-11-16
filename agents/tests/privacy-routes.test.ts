import { describe, expect, it, vi } from "vitest";
import { createPrivacyRoutes } from "../src/privacy/routes";
import { OBSERVABILITY_RETENTION, startSweeper, sweepExpired } from "../src/privacy/retention";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const mk = () => {
  const remove = vi.fn(async () => ({ receiptId: 7, counts: { reports: 2 } }));
  const exportData = vi.fn(async () => ({ tables: {} }));
  const routes = createPrivacyRoutes({ pool: {} as never, internalToken: token, remove, exportData }) as unknown as Route[];
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "proj-a" }) => {
    const h = new Headers(headers);
    const c = { req: { header: (n: string) => h.get(n) ?? undefined, json: async () => body }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const res = await routes.find((r) => r.method === method && r.path === path)!.handler(c);
    return { status: res.status, body: await res.json() };
  };
  return { remove, exportData, call };
};

describe("data request routes", () => {
  it("delete needs the project id repeated as confirmation", async () => {
    const m = mk();
    expect((await m.call("DELETE", "/projects/data", {})).status).toBe(400);
    expect((await m.call("DELETE", "/projects/data", { confirm: "proj-b" })).status).toBe(400);
    expect(m.remove).not.toHaveBeenCalled();
    expect(await m.call("DELETE", "/projects/data", { confirm: "proj-a" })).toMatchObject({ status: 200, body: { deleted: true, receiptId: 7 } });
    expect(m.remove).toHaveBeenCalledWith("proj-a");
  });
  it("export is for the caller's own project and user", async () => {
    const m = mk();
    await m.call("GET", "/projects/data/export");
    expect(m.exportData).toHaveBeenCalledWith("proj-a", "alice");
  });
  it("both answer 403 without the gateway identity", async () => {
    const m = mk();
    expect((await m.call("DELETE", "/projects/data", { confirm: "proj-a" }, {})).status).toBe(403);
    expect((await m.call("GET", "/projects/data/export", undefined, { authorization: "Bearer wrong" })).status).toBe(403);
    expect(m.remove).not.toHaveBeenCalled();
  });
  it("a failure answers 503 and never shows the error", async () => {
    const m = mk(); m.remove.mockRejectedValueOnce(new Error("secret detail"));
    const r = await m.call("DELETE", "/projects/data", { confirm: "proj-a" });
    expect(r).toEqual({ status: 503, body: { error: "Unavailable" } });
  });
});

describe("trace expiry", () => {
  it("every observability signal expires after 30 days", () => {
    expect(Object.values(OBSERVABILITY_RETENTION.observability).every((p) => p.maxAge === "30d")).toBe(true);
    expect(Object.keys(OBSERVABILITY_RETENTION.observability).sort()).toEqual(["feedback", "logs", "metrics", "scores", "spans"]);
  });
  it("a sweep reports counts per table and nothing else", async () => {
    const prune = vi.fn(async () => [{ domain: "observability", table: "spans", deleted: 12, done: true }]);
    expect(await sweepExpired({ prune })).toEqual([{ table: "observability.spans", deleted: 12, done: true }]);
  });
  it("the sweeper waits before its first pass, then runs daily, and stops when asked", async () => {
    vi.useFakeTimers();
    const prune = vi.fn(async () => []);
    const log = vi.fn();
    const stop = startSweeper({ prune }, log, 1000, 100);
    expect(prune).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(100); expect(prune).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000); expect(prune).toHaveBeenCalledTimes(2);
    stop(); await vi.advanceTimersByTimeAsync(5000); expect(prune).toHaveBeenCalledTimes(2);
    vi.useRealTimers();
  });
});
