// H12 (ADR #158 D5 step 1): GET /studio/memory, the last 50 decisions from the H11 decision log. Fakes only: the memory decision-log
// store and a lying fake store. No model, no network, no database.
import { describe, expect, it, vi } from "vitest";
import type { Decision, DecisionLogStore } from "../src/decisions/store";
import { memoryDecisionLogStore, type BriefRow, type FeedbackRow } from "../src/decisions/store-memory";
import type { InboxItem } from "../src/inbox/schema";
import { MEMORY_LIMIT, MemorySchema, readMemory, type MemoryDeps } from "../src/studio/memory";
import { createStudioRoutes } from "../src/studio/routes";

const CANARY = "CANARY-founder@example.com-my secret idea";
const T = (s: number) => new Date(Date.UTC(2026, 10, 18, 9, 0, s));
const RPT = "rpt_abcdefghij0123456789";
const inb = (n: number) => `inb_${String(n).padStart(20, "0")}`;
const inbox = (o: Partial<InboxItem> & { id: string; projectId: string }): InboxItem => ({
  gate: "quote", detail: { note: CANARY }, resume: { kind: "none", actions: ["approve", "decline"] }, status: "approved", decidedAt: T(10), decidedBy: CANARY,
  runKind: "report", runId: "r1", createdAt: T(0), expiresAt: T(59), ...o,
});
const feedback = (o: Partial<FeedbackRow> & { id: number; projectId: string }): FeedbackRow => ({ reportId: RPT, sectionId: "audience", value: "down", reason: "unclear", createdAt: T(5), ...o });
const brief = (o: Partial<BriefRow> & { id: number; projectId: string }): BriefRow => ({ version: 1, createdBy: "site", createdAt: T(1), content: { product: CANARY }, ...o });
const deps = (store: Pick<DecisionLogStore, "list">): MemoryDeps => ({ decisions: store });

describe("readMemory (H12)", () => {
  it("maps each source to ids, enums and ISO times, newest first, with no project id", async () => {
    const s = memoryDecisionLogStore({
      inbox: [inbox({ id: inb(1), projectId: "p1", status: "declined", decidedAt: T(3), gate: "day_cap" })],
      feedback: [feedback({ id: 7, projectId: "p1", createdAt: T(5), reason: null, value: "up" })],
      briefs: [brief({ id: 4, projectId: "p1", version: 2, createdBy: "user", createdAt: T(1) })],
    });
    const m = await readMemory(deps(s), "p1");
    expect(m).toEqual({ rows: [
      { source: "report_feedback", id: "7", at: T(5).toISOString(), reportId: RPT, sectionId: "audience", value: "up", reason: null },
      { source: "inbox", id: inb(1), at: T(3).toISOString(), gate: "day_cap", status: "declined" },
      { source: "brief", id: "4", at: T(1).toISOString(), version: 2, createdBy: "user" },
    ] });
    expect(MemorySchema.safeParse(m).success).toBe(true);
  });

  it("returns only the caller's project, even when the store hands back another project's rows", async () => {
    const real = memoryDecisionLogStore({ briefs: [brief({ id: 1, projectId: "p2" })], feedback: [feedback({ id: 2, projectId: "p1" })] });
    expect((await readMemory(deps(real), "p1")).rows.map((r) => r.id)).toEqual(["2"]);
    const lying: Pick<DecisionLogStore, "list"> = { list: async () => [
      { source: "brief", projectId: "p2", id: "9", at: T(9), version: 1, createdBy: "site" },
      { source: "brief", projectId: "p1", id: "8", at: T(8), version: 1, createdBy: "site" },
    ] };
    expect((await readMemory(deps(lying), "p1")).rows.map((r) => r.id)).toEqual(["8"]);
  });

  it("asks the store for 50 and never returns more than 50, newest first", async () => {
    const list = vi.fn(async (projectId: string): Promise<Decision[]> =>
      Array.from({ length: 70 }, (_, i) => ({ source: "brief" as const, projectId, id: String(i + 1), at: T(i), version: i + 1, createdBy: "site" as const })));
    const m = await readMemory(deps({ list }), "p1");
    expect(MEMORY_LIMIT).toBe(50);
    expect(list).toHaveBeenCalledWith("p1", { limit: 50 });
    expect(m.rows).toHaveLength(50);
    expect(m.rows[0]).toMatchObject({ id: "70" });
    expect(m.rows[49]).toMatchObject({ id: "21" });
  });

  it("refuses a row whose id is free text, so a canary in an id never leaves", async () => {
    const lying: Pick<DecisionLogStore, "list"> = { list: async () => [{ source: "brief", projectId: "p1", id: CANARY, at: T(1), version: 1, createdBy: "site" }] };
    await expect(readMemory(deps(lying), "p1")).rejects.toThrow();
  });
});

describe("GET /studio/memory (H12)", () => {
  const token = "t".repeat(32);
  const noFile = (): string => { throw new Error("no file"); };
  const dev = { DEPLOY_ENV: "development" };
  const base = { internalToken: token, schedules: () => ({ get: async () => null }), env: dev, readFile: noFile };
  const ok = { authorization: `Bearer ${token}`, "x-wisentry-user": "alice", "x-wisentry-project": "p1" };
  type Route = { path: string; method: string; handler: (c: unknown) => Promise<Response> };
  const call = async (routes: ReturnType<typeof createStudioRoutes>, url: string, headers: Record<string, string>) => {
    const h = new Headers(headers);
    const r = (routes as unknown as Route[]).find((x) => x.path === "/studio/memory" && x.method === "GET")!;
    const res = await r.handler({ req: { url: `http://x${url}`, header: (n: string) => h.get(n) ?? undefined, param: () => undefined }, json: (b: unknown, s = 200) => Response.json(b, { status: s }) });
    const text = await res.text();
    return { status: res.status, body: JSON.parse(text), text };
  };
  const world = () => memoryDecisionLogStore({
    inbox: [inbox({ id: inb(1), projectId: "p1", decidedAt: T(20) }), inbox({ id: inb(2), projectId: "p2", decidedAt: T(30) })],
    feedback: [feedback({ id: 3, projectId: "p1", createdAt: T(15) }), feedback({ id: 4, projectId: "p2", createdAt: T(25) })],
    briefs: [brief({ id: 5, projectId: "p1", createdAt: T(10) }), brief({ id: 6, projectId: "p2", createdAt: T(35) })],
  });

  it("registers one GET route with memory deps only, and no write route", () => {
    const paths = (rs: ReturnType<typeof createStudioRoutes>) => (rs as unknown as Route[]).filter((r) => r.path.startsWith("/studio/memory")).map((r) => `${r.method} ${r.path}`);
    expect(paths(createStudioRoutes(base))).toEqual([]);
    expect(paths(createStudioRoutes({ ...base, memory: deps(world()) }))).toEqual(["GET /studio/memory"]);
  });

  it("answers 403 outside development, and reads nothing", async () => {
    const list = vi.fn(async () => []);
    for (const env of [{ DEPLOY_ENV: "production" }, { DEPLOY_ENV: "staging" }, {}]) {
      const r = await call(createStudioRoutes({ ...base, env, memory: deps({ list }) }), "/studio/memory", ok);
      expect(r, JSON.stringify(env)).toMatchObject({ status: 403, body: { error: "Forbidden" } });
    }
    expect(list).not.toHaveBeenCalled();
  });

  it("answers 403 without the gateway token or the project header", async () => {
    const routes = createStudioRoutes({ ...base, memory: deps(world()) });
    expect((await call(routes, "/studio/memory", {})).status).toBe(403);
    expect((await call(routes, "/studio/memory", { ...ok, authorization: "Bearer nope" })).status).toBe(403);
    expect((await call(routes, "/studio/memory", { authorization: ok.authorization, "x-wisentry-user": "alice" })).status).toBe(403);
  });

  it("returns the header project's decisions, newest first, and the output passes zod", async () => {
    const r = await call(createStudioRoutes({ ...base, memory: deps(world()) }), "/studio/memory", ok);
    expect(r.status).toBe(200);
    expect(MemorySchema.safeParse(r.body).success).toBe(true);
    expect(r.body.rows.map((x: { source: string; id: string }) => `${x.source}:${x.id}`)).toEqual([`inbox:${inb(1)}`, "report_feedback:3", "brief:5"]);
  });

  it("answers 400 for any query parameter, so a project id in the query is never read", async () => {
    const routes = createStudioRoutes({ ...base, memory: deps(world()) });
    for (const q of ["?projectId=p2", "?limit=200", "?since=2026-11-18T00:00:00Z", "?x="]) {
      const r = await call(routes, `/studio/memory${q}`, ok);
      expect(r, q).toMatchObject({ status: 400, body: { error: "Invalid request" } });
    }
  });

  it("never lets a canary through: detail, resume, content and decided_by stay out of the body", async () => {
    const r = await call(createStudioRoutes({ ...base, memory: deps(world()) }), "/studio/memory", ok);
    expect(r.status).toBe(200);
    expect(r.text).not.toMatch(/CANARY|example\.com|secret idea|detail|resume|content|decidedBy|projectId/);
  });

  it("answers 503 with a fixed body when the store throws, and logs no canary", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom: Pick<DecisionLogStore, "list"> = { list: async () => { throw new Error(CANARY); } };
    const r = await call(createStudioRoutes({ ...base, memory: deps(boom) }), "/studio/memory", ok);
    expect(r).toMatchObject({ status: 503, body: { error: "Unavailable" } });
    const logged = [...warn.mock.calls, ...err.mock.calls].flat().map(String).join("\n");
    expect(logged).toContain("studio.memory");
    expect(logged).not.toMatch(/CANARY|example\.com|secret idea/);
    warn.mockRestore();
    err.mockRestore();
  });

  it("answers 503 when a stored row would not pass the output schema, with no canary in the body", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const lying: Pick<DecisionLogStore, "list"> = { list: async () => [{ source: "inbox", projectId: "p1", id: CANARY, at: T(1), gate: "quote", status: "approved" }] };
    const r = await call(createStudioRoutes({ ...base, memory: deps(lying) }), "/studio/memory", ok);
    expect(r).toMatchObject({ status: 503, body: { error: "Unavailable" } });
    expect(r.text).not.toContain("CANARY");
    warn.mockRestore();
  });
});
