import { Mastra } from "@mastra/core/mastra";
import { InMemoryStore } from "@mastra/core/storage";
import { describe, expect, it } from "vitest";
import { createMonitorRoutes } from "../src/monitor/routes";
import { runMonitor } from "../src/monitor/run";
import { createMonitorWorkflow, ensureMonitorSchedule, monitorScheduleIdFor, MONITOR_CRON } from "../src/monitor/workflow";
import { ensureProjectSchedules } from "../src/mastra/schedules";
import { START_ROUTES } from "../src/projects/access";
import { makeWorld, type Post } from "./helpers/monitor-fakes";

const token = "t".repeat(32);
type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
const post = (topic: number, n: number, day: string, host: string): Post => ({ topic, n, day, host });

function routesFor(w: ReturnType<typeof makeWorld>, withRun: boolean) {
  const routes = createMonitorRoutes({ store: w.store, themes: w.themes, obs: w.obs, internalToken: token, clock: w.deps.clock, ...(withRun ? { run: (p: string) => runMonitor(w.deps, { projectId: p, trigger: "manual" }) } : {}) }) as unknown as Route[];
  const call = async (method: string, path: string, project: string, query = "") => {
    const h = new Headers({ authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": project });
    const c = { req: { url: `http://x${path}${query}`, header: (n: string) => h.get(n) ?? undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) };
    const r = routes.find((x) => x.method === method && x.path === path);
    if (!r) return undefined;
    const res = await r.handler(c);
    return { status: res.status, body: await res.json() };
  };
  return call;
}

describe("monitor routes", () => {
  it("lists a project's themes with their verdict and series, and its alerts, and nobody else's", async () => {
    const w = makeWorld(); const p = "proj-a";
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    const call = routesFor(w, true);
    expect((await call("POST", "/monitor/run", p))!.status).toBe(202);
    const t = await call("GET", "/monitor/themes", p);
    expect(t!.body.themes).toHaveLength(1);
    expect(t!.body.themes[0]).toMatchObject({ size: 3, recurring: false, flags: ["small_sample"], series: [{ day: "2026-11-10", items: 3, sources: 3 }] });
    expect((await call("GET", "/monitor/themes", "proj-b"))!.body.themes).toEqual([]);
    expect((await call("GET", "/monitor/alerts", p))!.body.alerts).toEqual([]);
    expect((await call("GET", "/monitor/alerts", p, "?status=bogus"))!.status).toBe(400);
    expect((await call("GET", "/monitor/alerts", p, "?limit=0"))!.status).toBe(400);
  });
  it("refuses a caller without the gateway token", async () => {
    const w = makeWorld();
    const [r] = createMonitorRoutes({ store: w.store, themes: w.themes, obs: w.obs, internalToken: token, clock: w.deps.clock }) as unknown as Route[];
    const res = await r!.handler({ req: { url: "http://x/monitor/themes", header: () => undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
    expect(res.status).toBe(403);
  });
  it("the manual run route exists only when it is given (it is left out in production)", () => {
    const w = makeWorld();
    expect(createMonitorRoutes({ store: w.store, themes: w.themes, obs: w.obs, internalToken: token, clock: w.deps.clock }).map((r) => (r as unknown as Route).path)).toEqual(["/monitor/themes", "/monitor/alerts"]);
  });
  it("a manual run needs consent like every other run-starting route", () => {
    expect(START_ROUTES.some((r) => r.method === "POST" && r.path.test("/monitor/run"))).toBe(true);
  });
});

describe("monitorRun workflow and schedules", () => {
  it("runs through Mastra and returns counts only", async () => {
    const w = makeWorld(); const p = w.project();
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    const wf = createMonitorWorkflow(w.deps);
    const r = await (await wf.createRun()).start({ inputData: { projectId: p, trigger: "schedule" } });
    expect(r.status).toBe("success");
    expect((r as { result: { status: string } }).result.status).toBe("done");
    const again = await (await wf.createRun()).start({ inputData: { projectId: p, trigger: "schedule" } });
    expect((again as { result: { status: string } }).result.status).toBe("duplicate");
  });
  it("H18: the run's spend carries the Mastra runId; the spend runId stays the monitor run id", async () => {
    const { memorySpendStore } = await import("../src/spend/store");
    const w = makeWorld(); const p = w.project(); const spend = memorySpendStore();
    await w.add(p, [post(1, 1, "2026-11-10", "a.example"), post(1, 2, "2026-11-10", "b.example"), post(1, 3, "2026-11-10", "c.example")]);
    const nameTheme = async ({ budget }: { budget: { spend: (k: "model", e: { inputTokens: number; outputTokens: number; usd: number }) => void } }) => {
      budget.spend("model", { inputTokens: 100, outputTokens: 10, usd: 0.001 }); return "label"; // a fake labeller: no model
    };
    const wf = createMonitorWorkflow({ ...w.deps, nameTheme, spend: { store: spend, clock: w.deps.clock, caps: { projectUsd: 5, totalUsd: 50 } } });
    const r = await (await wf.createRun({ runId: "wf-mon-1" })).start({ inputData: { projectId: p, trigger: "schedule" } });
    expect(r.status).toBe("success");
    const runId = (r as { result: { runId: string } }).result.runId;
    const ev = await spend.events(p);
    expect(ev.length).toBeGreaterThan(0);
    expect(ev.every((e) => e.wfRunId === "wf-mon-1" && e.runId === runId)).toBe(true);
  });
  it("creates one schedule per project at 09:00 UTC, once, even when called twice at the same time", async () => {
    const w = makeWorld();
    const mastra = new Mastra({ workflows: { monitorRun: createMonitorWorkflow(w.deps) }, storage: new InMemoryStore() });
    const p = w.project();
    const [a, b] = await Promise.all([ensureMonitorSchedule(mastra, p), ensureMonitorSchedule(mastra, p)]);
    expect([a.created, b.created].filter(Boolean)).toHaveLength(1);
    const list = await mastra.schedules.list({ workflowId: "monitorRun" });
    expect(list).toHaveLength(1);
    expect(MONITOR_CRON).toBe("0 9 * * *");
    expect(monitorScheduleIdFor("Acme.Co")).not.toBe(monitorScheduleIdFor("acme-co"));
  });
  it("ensureProjectSchedules creates the monitor schedule and reports which ones are in place", async () => {
    const w = makeWorld();
    const mastra = new Mastra({ workflows: { monitorRun: createMonitorWorkflow(w.deps) }, storage: new InMemoryStore() });
    const p = w.project();
    expect(await ensureProjectSchedules(mastra, p, { monitor: true })).toEqual({ monitor: true });
    expect(await ensureProjectSchedules(mastra, p, { monitor: true })).toEqual({ monitor: true });
    expect(await mastra.schedules.list({ workflowId: "monitorRun" })).toHaveLength(1);
    // One kind failing is reported and does not stop the others.
    const broken = { schedules: { get: async () => undefined, create: async () => { throw new Error("storage down"); } } } as never;
    expect(await ensureProjectSchedules(broken, p, { monitor: true, listener: true })).toEqual({ listener: false, monitor: false });
  });
});
