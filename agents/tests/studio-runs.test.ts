// H4: the Studio runs read (GET /studio/runs?since and GET /studio/runs/:runId). Fakes only: the memory run, spend and inbox stores.
// No model, no network.
import { describe, expect, it, vi } from "vitest";
import { memoryRunStore } from "../src/harness/store-memory";
import type { RunCost } from "../src/harness/store";
import { memoryInboxStore } from "../src/inbox/store";
import { memorySpendStore } from "../src/spend/store";
import { readRunDetail, readRunList, RunDetailSchema, RunListSchema, type RunsDeps } from "../src/studio/runs";
import { createStudioRoutes } from "../src/studio/routes";

const T0 = new Date("2026-11-18T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const CAPS = { projectUsd: 5 };

function world() {
  const costs = new Map<string, RunCost>();
  const runs = memoryRunStore({ costs: (p, r) => costs.get(`${p}/${r}`) });
  const spend = memorySpendStore();
  const inbox = memoryInboxStore();
  const deps: RunsDeps = { runs, spend, inbox, caps: CAPS, clock: () => T0 };
  const start = (projectId: string, runId: string, startedAt: Date, extra: Record<string, unknown> = {}) =>
    runs.start({ runId, projectId, workflowId: "listenerRun", runKind: "listener", trigger: "schedule", startedAt, ...extra });
  const cost = (projectId: string, runId: string, usd: number) => costs.set(`${projectId}/${runId}`, { usd, inputTokens: 100, outputTokens: 20, modelCalls: 2, pages: 3, paidCalls: 1 });
  return { runs, spend, inbox, deps, start, cost };
}
const quote = { gate: "quote" as const, detail: { usd: 0.4 }, resume: { kind: "workflow" as const, workflowId: "insightExplore", stepId: "quote", actions: ["approve" as const, "decline" as const] } };

describe("readRunList (H4)", () => {
  it("reads an empty list with this month's spend header and the default cap", async () => {
    const w = world();
    const l = await readRunList(w.deps, "p1", {});
    expect(l).toEqual({ rows: [], month: "2026-11", spendUsd: 0, capUsd: 5 });
    expect(RunListSchema.safeParse(l).success).toBe(true);
  });

  it("lists only the project's runs, newest first, with cost, sources, duration and open items", async () => {
    const w = world();
    await w.start("p1", "run-a", at(-60));
    await w.start("p1", "run-b", at(-10), { moduleRunId: "ins-1" });
    await w.start("p2", "run-c", at(-5));
    await w.runs.finish("p1", "run-a", { status: "success", counts: { sources: { reddit: 4, hn: 2 }, reasons: { dup: 1 } }, finishedAt: at(-58) });
    await w.runs.finish("p1", "run-b", { status: "suspended", finishedAt: at(-9) });
    w.cost("p1", "run-a", 0.12);
    await w.inbox.open({ projectId: "p1", runKind: "insight_explore", runId: "ins-1", now: at(-9), ...quote });
    const l = await readRunList(w.deps, "p1", {});
    expect(l.rows.map((r) => r.runId)).toEqual(["run-b", "run-a"]);
    expect(l.rows[1]).toEqual({
      runId: "run-a", workflowId: "listenerRun", runKind: "listener", trigger: "schedule", status: "success", stopReason: null, attempt: 1,
      startedAt: at(-60).toISOString(), finishedAt: at(-58).toISOString(), durationMs: 120_000, costUsd: 0.12, sources: 6, openItems: 0,
    });
    expect(l.rows[0]).toMatchObject({ status: "suspended", finishedAt: null, durationMs: null, costUsd: 0, sources: 0, openItems: 1 });
    expect(RunListSchema.safeParse(l).success).toBe(true);
  });

  it("keeps runs started at or after since", async () => {
    const w = world();
    await w.start("p1", "old", at(-120));
    await w.start("p1", "edge", at(-30));
    await w.start("p1", "new", at(-1));
    const l = await readRunList(w.deps, "p1", { since: at(-30) });
    expect(l.rows.map((r) => r.runId)).toEqual(["new", "edge"]);
  });

  it("reads the header from this project's month spend and its own month limit", async () => {
    const w = world();
    const ev = (projectId: string, usd: number, when: Date) => w.spend.append({ projectId, runKind: "report", runId: `s-${usd}`, kind: "paid", inputTokens: 0, outputTokens: 0, usd, at: when });
    await ev("p1", 0.5, at(-60));
    await ev("p1", 0.25, new Date("2026-10-31T23:00:00Z")); // last month
    await ev("p2", 3, at(-60));
    await w.spend.setLimit("p1", 8);
    const l = await readRunList(w.deps, "p1", {});
    expect(l.spendUsd).toBeCloseTo(0.5);
    expect(l.capUsd).toBe(8);
  });

  it("returns ids, enums, numbers and times only: no key outside the schema", async () => {
    const w = world();
    await w.start("p1", "run-a", at(-1));
    const l = await readRunList(w.deps, "p1", {});
    expect(Object.keys(l).sort()).toEqual(["capUsd", "month", "rows", "spendUsd"]);
    expect(RunListSchema.strict().safeParse({ ...l, extra: 1 }).success).toBe(false);
  });
});

describe("readRunDetail (H4)", () => {
  it("reads another project's run id as missing", async () => {
    const w = world();
    await w.start("p2", "run-c", at(-5));
    expect(await readRunDetail(w.deps, "p1", "run-c")).toBeUndefined();
    expect(await readRunDetail(w.deps, "p1", "nope")).toBeUndefined();
  });

  it("returns the run, its timed steps, its cost and only its open inbox items", async () => {
    const w = world();
    await w.start("p1", "run-b", at(-10), { moduleRunId: "ins-1", quoteUsd: 0.4, ceilingUsd: 0.5 });
    await w.start("p1", "run-x", at(-8));
    await w.runs.putSteps("p1", "run-b", [
      { stepId: "fetch", attempt: 1, status: "success", startedAt: at(-10), endedAt: at(-9) },
      { stepId: "verify", attempt: 1, status: "failed", startedAt: at(-9), endedAt: at(-8), errorCode: "TypeError" },
      { stepId: "write", attempt: 1, status: "skipped" },
    ]);
    await w.runs.finish("p1", "run-b", { status: "failed", stopReason: "verify_failed", counts: { sources: { reddit: 3 } }, finishedAt: at(-8) });
    w.cost("p1", "run-b", 0.07);
    const open1 = await w.inbox.open({ projectId: "p1", runKind: "insight_explore", runId: "ins-1", now: at(-9), ...quote });
    const open2 = await w.inbox.open({ projectId: "p1", runKind: "other", runId: "x-2", now: at(-9), ...quote, resume: { ...quote.resume, runId: "run-b" } });
    const decided = await w.inbox.open({ projectId: "p1", runKind: "third", runId: "run-b", now: at(-9), ...quote });
    await w.inbox.decide("p1", decided.id, "approved", "alice", at(-8));
    await w.inbox.open({ projectId: "p1", runKind: "insight_explore", runId: "run-x", now: at(-8), ...quote });
    await w.inbox.open({ projectId: "p2", runKind: "insight_explore", runId: "run-b", now: at(-8), ...quote });

    const d = (await readRunDetail(w.deps, "p1", "run-b"))!;
    expect(RunDetailSchema.safeParse(d).success).toBe(true);
    expect(d.run).toMatchObject({ runId: "run-b", status: "failed", stopReason: "verify_failed", moduleRunId: "ins-1", parentRunId: null, quoteUsd: 0.4, ceilingUsd: 0.5, sources: 3, costUsd: 0.07, durationMs: 120_000, openItems: 2 });
    expect(d.run.counts).toEqual({ sources: { reddit: 3 } });
    expect(d.steps).toEqual([
      { stepId: "fetch", attempt: 1, status: "success", startedAt: at(-10).toISOString(), endedAt: at(-9).toISOString(), durationMs: 60_000, errorCode: null },
      { stepId: "verify", attempt: 1, status: "failed", startedAt: at(-9).toISOString(), endedAt: at(-8).toISOString(), durationMs: 60_000, errorCode: "TypeError" },
      { stepId: "write", attempt: 1, status: "skipped", startedAt: null, endedAt: null, durationMs: null, errorCode: null },
    ]);
    expect(d.cost).toEqual({ usd: 0.07, inputTokens: 100, outputTokens: 20, modelCalls: 2, pages: 3, paidCalls: 1 });
    expect(d.inbox.map((i) => i.id).sort()).toEqual([open1.id, open2.id].sort());
    expect(d.inbox[0]).toEqual({ id: expect.stringMatching(/^inb_/), gate: "quote", actions: ["approve", "decline"], createdAt: at(-9).toISOString(), expiresAt: expect.any(String) });
  });

  it("reads zero cost when the run spent nothing", async () => {
    const w = world();
    await w.start("p1", "run-a", at(-1));
    const d = (await readRunDetail(w.deps, "p1", "run-a"))!;
    expect(d.cost).toEqual({ usd: 0, inputTokens: 0, outputTokens: 0, modelCalls: 0, pages: 0, paidCalls: 0 });
    expect(d.steps).toEqual([]);
    expect(d.inbox).toEqual([]);
  });
});

describe("GET /studio/runs and /studio/runs/:runId (H4)", () => {
  const token = "t".repeat(32);
  const noFile = (): string => { throw new Error("no file"); };
  const dev = { DEPLOY_ENV: "development" };
  const base = { internalToken: token, schedules: () => ({ get: async () => null }), env: dev, readFile: noFile };
  const ok = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "p1" };
  type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
  const call = async (routes: ReturnType<typeof createStudioRoutes>, routePath: string, url: string, headers: Record<string, string>, params: Record<string, string> = {}) => {
    const h = new Headers(headers);
    const r = (routes as unknown as Route[]).find((x) => x.path === routePath && x.method === "GET")!;
    const res = await r.handler({ req: { url: `http://x${url}`, header: (n: string) => h.get(n) ?? undefined, param: (n: string) => params[n] }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
    return { status: res.status, body: await res.json() };
  };

  it("registers both routes, GET only, with runs deps in development only", () => {
    const w = world();
    const paths = (rs: ReturnType<typeof createStudioRoutes>) => (rs as unknown as Route[]).filter((r) => r.path.startsWith("/studio/runs")).map((r) => `${r.method} ${r.path}`);
    expect(paths(createStudioRoutes(base))).toEqual([]);
    expect(paths(createStudioRoutes({ ...base, runs: w.deps }))).toEqual(["GET /studio/runs", "GET /studio/runs/:runId"]);
    expect(paths(createStudioRoutes({ ...base, env: { DEPLOY_ENV: "production" }, runs: w.deps }))).toEqual([]);
    expect(paths(createStudioRoutes({ ...base, env: {}, runs: w.deps }))).toEqual([]);
  });

  it("answers 403 without the gateway token or the project header", async () => {
    const routes = createStudioRoutes({ ...base, runs: world().deps });
    expect((await call(routes, "/studio/runs", "/studio/runs", {})).status).toBe(403);
    expect((await call(routes, "/studio/runs", "/studio/runs", { ...ok, authorization: "Bearer nope" })).status).toBe(403);
    expect((await call(routes, "/studio/runs/:runId", "/studio/runs/run-a", { authorization: ok.authorization, "x-wisentry-user": "alice" }, { runId: "run-a" })).status).toBe(403);
  });

  it("lists the header project's runs, and the output passes zod", async () => {
    const w = world();
    await w.start("p1", "run-a", at(-60));
    await w.start("p2", "run-c", at(-5));
    const r = await call(createStudioRoutes({ ...base, runs: w.deps }), "/studio/runs", "/studio/runs?projectId=p2", ok);
    expect(r.status).toBe(200);
    expect(RunListSchema.safeParse(r.body).success).toBe(true);
    expect(r.body.rows.map((x: { runId: string }) => x.runId)).toEqual(["run-a"]);
  });

  it("filters by a valid since cursor and answers 400 for a bad one", async () => {
    const w = world();
    await w.start("p1", "old", at(-120));
    await w.start("p1", "new", at(-1));
    const routes = createStudioRoutes({ ...base, runs: w.deps });
    const good = await call(routes, "/studio/runs", `/studio/runs?since=${encodeURIComponent(at(-30).toISOString())}`, ok);
    expect(good.body.rows.map((x: { runId: string }) => x.runId)).toEqual(["new"]);
    for (const bad of ["yesterday", "2026-13-01T00:00:00Z", "", "1700000000000", "2026-11-18"]) {
      const r = await call(routes, "/studio/runs", `/studio/runs?since=${encodeURIComponent(bad)}`, ok);
      expect(r.status, bad).toBe(400);
      expect(r.body).toEqual({ error: "Invalid request" });
    }
  });

  it("answers 404 for another project's run id and 400 for a malformed one", async () => {
    const w = world();
    await w.start("p2", "run-c", at(-5));
    const routes = createStudioRoutes({ ...base, runs: w.deps });
    const other = await call(routes, "/studio/runs/:runId", "/studio/runs/run-c", ok, { runId: "run-c" });
    expect(other).toEqual({ status: 404, body: { error: "Not found" } });
    const bad = await call(routes, "/studio/runs/:runId", "/studio/runs/x", ok, { runId: "a b<script>" });
    expect(bad.status).toBe(400);
  });

  it("returns the project's run detail, and the output passes zod", async () => {
    const w = world();
    await w.start("p1", "3f2a9c1e-0b7d-4e55-9a61-2c8d4f1e7b90", at(-5));
    const r = await call(createStudioRoutes({ ...base, runs: w.deps }), "/studio/runs/:runId", "/studio/runs/3f2a9c1e", ok, { runId: "3f2a9c1e-0b7d-4e55-9a61-2c8d4f1e7b90" });
    expect(r.status).toBe(200);
    expect(RunDetailSchema.safeParse(r.body).success).toBe(true);
    expect(r.body.run.runId).toBe("3f2a9c1e-0b7d-4e55-9a61-2c8d4f1e7b90");
  });

  it("never throws: a failing store answers 503 with no detail, and the log holds the error class only", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const w = world();
    const boom = async () => { throw new Error("boom founder@example.com my idea"); };
    const routes = createStudioRoutes({ ...base, runs: { ...w.deps, runs: { ...w.runs, list: boom, get: boom } } });
    const list = await call(routes, "/studio/runs", "/studio/runs", ok);
    const one = await call(routes, "/studio/runs/:runId", "/studio/runs/run-a", ok, { runId: "run-a" });
    expect(list).toEqual({ status: 503, body: { error: "Unavailable" } });
    expect(one).toEqual({ status: 503, body: { error: "Unavailable" } });
    const logged = [...warn.mock.calls, ...err.mock.calls].flat().map(String).join("\n");
    expect(logged).toContain("studio.runs");
    expect(logged).not.toMatch(/boom|example\.com|idea/);
    warn.mockRestore();
    err.mockRestore();
  });

  it("answers 503 when a stored row would not pass the output schema", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const w = world();
    await w.start("p1", "run-a", at(-1));
    const routes = createStudioRoutes({ ...base, runs: { ...w.deps, runs: { ...w.runs, cost: async () => ({ usd: -1, inputTokens: 0, outputTokens: 0, modelCalls: 0, pages: 0, paidCalls: 0 }) } } });
    expect((await call(routes, "/studio/runs", "/studio/runs", ok)).status).toBe(503);
    warn.mockRestore();
  });
});
