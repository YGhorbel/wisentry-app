// H22: the spend read for Studio Settings > Usage, and its GET /studio/usage route.
// Fakes only: the memory spend store and the memory inbox store. No model, no network.
import { describe, expect, it, vi } from "vitest";
import { memoryInboxStore } from "../src/inbox/store";
import { decideItem } from "../src/inbox/service";
import { memoryInsightStore } from "../src/insights/store";
import { openCapItem } from "../src/spend/cap-inbox";
import { openProjectBudget, type SpendDeps } from "../src/spend/project-budget";
import { memorySpendStore, type SpendStore } from "../src/spend/store";
import { readSpendUsage, type UsageDeps } from "../src/spend/usage";
import { createStudioRoutes } from "../src/studio/routes";

const T0 = new Date("2026-11-18T09:00:00Z");
const CAPS = { projectUsd: 5, totalUsd: 50, dayProjectUsd: 1, dayTotalUsd: 10 };
const paid = (projectId: string, usd: number, at = T0) => ({ projectId, runKind: "report", runId: `r-${Math.random()}`, kind: "paid" as const, inputTokens: 0, outputTokens: 0, usd, at });
const mk = (store: SpendStore = memorySpendStore(), inbox = memoryInboxStore(), caps = CAPS): UsageDeps & { store: SpendStore; inbox: ReturnType<typeof memoryInboxStore> } =>
  ({ store, inbox, caps, clock: () => T0 });

describe("readSpendUsage (H22)", () => {
  it("reads zeros and the default caps when nothing was spent", async () => {
    const u = await readSpendUsage(mk(), "p1");
    expect(u).toEqual({
      day: "2026-11-18", month: "2026-11",
      project: { spentUsd: 0, capUsd: 1, raiseUsd: 0 }, total: { spentUsd: 0, capUsd: 10 },
      monthSpentUsd: 0, state: "ok", capItem: null,
    });
  });

  it("reads today's spend for the project and in total, and this month for the project", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.3));
    await d.store.append(paid("p1", 0.2, new Date("2026-11-02T10:00:00Z"))); // this month, not today
    await d.store.append(paid("p1", 0.4, new Date("2026-10-31T23:00:00Z"))); // last month
    await d.store.append(paid("p2", 2));
    const u = await readSpendUsage(d, "p1");
    expect(u.project.spentUsd).toBeCloseTo(0.3);
    expect(u.total.spentUsd).toBeCloseTo(2.3);
    expect(u.monthSpentUsd).toBeCloseTo(0.5);
    expect(u.state).toBe("ok");
  });

  it("adds today's raise to the project cap, a raise on another day counts for nothing", async () => {
    const d = mk();
    await d.store.raiseDay("p1", "2026-11-18", 1);
    expect((await readSpendUsage(d, "p1")).project).toEqual({ spentUsd: 0, capUsd: 2, raiseUsd: 1 });
    const other = mk();
    await other.store.raiseDay("p1", "2026-11-17", 1);
    expect((await readSpendUsage(other, "p1")).project).toEqual({ spentUsd: 0, capUsd: 1, raiseUsd: 0 });
  });

  it("uses the project's own day cap, never above the total day cap", async () => {
    const d = mk();
    await d.store.setDayLimit("p1", 20);
    expect((await readSpendUsage(d, "p1")).project.capUsd).toBe(10);
  });

  it("is at the project cap when the project spent its day cap, with the open raise item", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    const u = await readSpendUsage(d, "p1");
    expect(u.state).toBe("project_cap");
    expect(u.capItem).toEqual({ id: expect.stringMatching(/^inb_[a-z0-9]{20}$/), actions: ["raise_limit", "wait"] });
  });

  it("is at the project cap when a run was refused below the cap (the hold did not fit)", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.5));
    const deps: SpendDeps = { store: d.store, clock: () => T0, caps: CAPS, inbox: d.inbox };
    const r = await openProjectBudget(deps, { projectId: "p1", runKind: "report", runId: "run-1", holdUsd: 0.75 });
    expect(r.ok).toBe(false);
    const u = await readSpendUsage(d, "p1");
    expect(u.state).toBe("project_cap");
    expect(u.capItem?.actions).toEqual(["raise_limit", "wait"]);
  });

  it("is at the project cap with no item when nothing was refused yet", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    const u = await readSpendUsage(d, "p1");
    expect(u.state).toBe("project_cap");
    expect(u.capItem).toBeNull();
  });

  it("is at the total cap when all projects spent the total day cap, even if this project has room", async () => {
    const d = mk();
    await d.store.append(paid("p2", 10));
    await openCapItem(d.inbox, "p1", "total_day_cap", T0);
    const u = await readSpendUsage(d, "p1");
    expect(u.state).toBe("total_cap");
    expect(u.capItem?.actions).toEqual(["wait"]);
  });

  it("is at the total cap when the project cap is clamped to it, so no raise is offered", async () => {
    const d = mk(memorySpendStore(), memoryInboxStore(), { ...CAPS, dayProjectUsd: 10 });
    await d.store.append(paid("p1", 10));
    expect((await readSpendUsage(d, "p1")).state).toBe("total_cap");
  });

  it("ignores cap items of another day, a month cap item and items already answered", async () => {
    const d = mk();
    await openCapItem(d.inbox, "p1", "day_cap", new Date("2026-11-17T09:00:00Z"));
    await openCapItem(d.inbox, "p1", "monthly_cap", T0);
    expect((await readSpendUsage(d, "p1")).capItem).toBeNull();
    await openCapItem(d.inbox, "p1", "day_cap", T0);
    const id = (await readSpendUsage(d, "p1")).capItem!.id;
    const svc = { inbox: d.inbox, insights: memoryInsightStore(), spend: d.store, caps: CAPS, clock: () => T0, resumeWorkflow: vi.fn() };
    expect(await decideItem(svc, { projectId: "p1", userId: "u1", id, action: "raise_limit" })).toEqual({ ok: true, status: "approved" });
    const after = await readSpendUsage(d, "p1");
    expect(after.capItem).toBeNull();
    expect(after.project).toEqual({ spentUsd: 0, capUsd: 2, raiseUsd: 1 });
  });

  it("reads without an inbox", async () => {
    const d = mk();
    await d.store.append(paid("p1", 1));
    const u = await readSpendUsage({ store: d.store, caps: CAPS, clock: () => T0 }, "p1");
    expect(u).toMatchObject({ state: "project_cap", capItem: null });
  });
});

describe("GET /studio/usage (H22)", () => {
  const token = "t".repeat(32);
  const noFile = (): string => { throw new Error("no file"); };
  const base = { internalToken: token, schedules: () => ({ get: async () => null }), env: {}, readFile: noFile };
  const ok = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "p1" };
  const call = async (routes: ReturnType<typeof createStudioRoutes>, headers: Record<string, string>) => {
    const h = new Headers(headers);
    const r = routes.find((x) => x.path === "/studio/usage" && x.method === "GET") as unknown as { handler: (c: unknown) => Promise<Response> };
    const res = await r.handler({ req: { url: "http://x/studio/usage", header: (n: string) => h.get(n) ?? undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
    return { status: res.status, body: await res.json() };
  };

  it("is registered only with usage deps, as a GET", () => {
    expect(createStudioRoutes(base).some((r) => r.path === "/studio/usage")).toBe(false);
    const routes = createStudioRoutes({ ...base, usage: mk() });
    expect(routes.filter((r) => r.path === "/studio/usage").map((r) => r.method)).toEqual(["GET"]);
  });
  it("answers 403 without the gateway token or project header", async () => {
    const routes = createStudioRoutes({ ...base, usage: mk() });
    expect((await call(routes, {})).status).toBe(403);
    expect((await call(routes, { ...ok, authorization: "Bearer nope" })).status).toBe(403);
  });
  it("reads the project from the trusted header", async () => {
    const d = mk();
    await d.store.append(paid("p1", 0.25));
    await d.store.append(paid("p2", 0.5));
    const r = await call(createStudioRoutes({ ...base, usage: d }), ok);
    expect(r.status).toBe(200);
    expect(r.body.project.spentUsd).toBeCloseTo(0.25);
    expect(r.body.total.spentUsd).toBeCloseTo(0.75);
  });
  it("answers 503 with no detail when the store fails, and logs the error class only", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = { ...memorySpendStore(), daySpend: async () => { throw new Error("boom secret founder@example.com"); } };
    const r = await call(createStudioRoutes({ ...base, usage: mk(bad) }), ok);
    expect(r.status).toBe(503);
    expect(JSON.stringify(r.body)).not.toContain("boom");
    const logged = [...err.mock.calls, ...warn.mock.calls].flat().map(String).join("\n");
    expect(logged).toContain("studio.usage");
    expect(logged).not.toMatch(/boom|example\.com/);
    err.mockRestore();
    warn.mockRestore();
  });
});
