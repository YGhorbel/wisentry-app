// Contract tests for the run store (H1, ADR #158 D1): the same cases run on the memory fake and on Postgres (0035).
// The Postgres half needs DATABASE_URL and the migrated schema (npm run db:migrate); without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import type { RunStart, RunStepsPruneStore, RunStore, RunSweepStore } from "../src/harness/store";
import { memoryRunStore } from "../src/harness/store-memory";
import { pgRunStore } from "../src/harness/store-pg";

const rid = () => Math.random().toString(36).slice(2, 10);
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const projects: string[] = [];
const fresh = () => { const p = `pgtest-run-${rid()}`; projects.push(p); return p; };
const T0 = new Date("2026-11-18T10:00:00.000Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const start = (projectId: string, over: Partial<RunStart> = {}): RunStart => ({
  runId: `run-${rid()}${rid()}`, projectId, workflowId: "listenerRun", runKind: "listener", trigger: "schedule", startedAt: T0, ...over,
});
/** Reads the row until it is no longer `running`, for at most `ms`, and returns the last read. */
async function notRunning<T extends { status: string } | undefined>(read: () => Promise<T>, ms = 5_000): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const row = await read();
    if (row?.status !== "running" || Date.now() >= until) return row;
    await new Promise((ok) => setTimeout(ok, 25));
  }
}

function contract(name: string, make: () => RunStore & RunSweepStore & RunStepsPruneStore) {
  describe(name, () => {
    it("start writes a running row at attempt 1 with empty counts, and get reads it back", async () => {
      const s = make(), p = fresh(), r = start(p, { moduleRunId: "lr_1", quoteUsd: 0.25, ceilingUsd: 0.5 });
      expect(await s.start(r)).toEqual({ created: true });
      expect(await s.get(p, r.runId)).toEqual({ ...r, status: "running", attempt: 1, counts: {} });
    });
    it("C3: start keeps the class pack ref and reads it back; a row without one has none", async () => {
      const s = make(), p = fresh(), r = start(p, { packRef: "b2b@1" }), bare = start(p);
      await s.start(r); await s.start(bare);
      expect(await s.get(p, r.runId)).toEqual({ ...r, status: "running", attempt: 1, counts: {} });
      expect((await s.get(p, bare.runId))?.packRef).toBeUndefined();
      await expect(s.start(start(p, { packRef: "B2B idea text" }))).rejects.toThrow();
      await expect(s.start(start(p, { packRef: "b2x@1" }))).rejects.toThrow();
    });
    it("a second start of the same run id changes nothing and says so", async () => {
      const s = make(), p = fresh(), r = start(p);
      await s.start(r);
      expect(await s.start({ ...r, workflowId: "other", trigger: "dev" })).toEqual({ created: false });
      expect((await s.get(p, r.runId))?.workflowId).toBe("listenerRun");
    });
    it("finish writes the status, stop reason, counts and end time", async () => {
      const s = make(), p = fresh(), r = start(p);
      await s.start(r);
      const counts = { reasons: { budget: 1, stale: 3 }, sources: { "feed:hn": 2 } };
      expect(await s.finish(p, r.runId, { status: "failed", stopReason: "budget", counts, finishedAt: at(5) })).toBe(true);
      expect(await s.get(p, r.runId)).toEqual({ ...r, status: "failed", stopReason: "budget", counts, attempt: 1, finishedAt: at(5) });
    });
    it("a suspended run has no end time, and resume sets it running again at attempt 2", async () => {
      const s = make(), p = fresh(), r = start(p);
      await s.start(r);
      await s.finish(p, r.runId, { status: "suspended", finishedAt: at(1) });
      expect((await s.get(p, r.runId))?.finishedAt).toBeUndefined();
      expect(await s.resume(p, r.runId)).toBe(true);
      expect(await s.get(p, r.runId)).toMatchObject({ status: "running", attempt: 2 });
      await s.finish(p, r.runId, { status: "success", finishedAt: at(9) });
      expect(await s.get(p, r.runId)).toMatchObject({ status: "success", attempt: 2, finishedAt: at(9) });
    });
    it("resume refuses a run that already ended", async () => {
      const s = make(), p = fresh(), r = start(p);
      await s.start(r);
      await s.finish(p, r.runId, { status: "success", finishedAt: at(1) });
      expect(await s.resume(p, r.runId)).toBe(false);
      expect(await s.get(p, r.runId)).toMatchObject({ status: "success", attempt: 1 });
    });
    it("finish never changes a run the abandon sweep already ended (H3), and says so", async () => {
      // 1999 dates: the sweep and the prune act across projects, so these rows are older than any other test's.
      // On Postgres the sweep in harness-abandon-pg.test.ts (2001 cut-off) may claim this row first when the files
      // run in parallel, so the test does not care which sweep ended it, only that it ended and finish leaves it alone.
      // If that sweep holds the row lock but has not committed yet, ours skips the row (SKIP LOCKED) and get still
      // reads `running`, so wait (bounded) for the other commit before checking finish.
      const s = make(), p = fresh(), r = start(p, { startedAt: new Date("1999-01-01T00:00:00Z") });
      await s.start(r);
      await s.abandonStale({ before: new Date("1999-01-01T00:01:00Z"), now: new Date("1999-01-01T00:02:00Z"), stopReason: "abandoned_no_heartbeat", limit: 1000 });
      const ended = await notRunning(() => s.get(p, r.runId));
      expect(ended).toMatchObject({ status: "abandoned", stopReason: "abandoned_no_heartbeat", finishedAt: expect.any(Date) });
      expect(await s.finish(p, r.runId, { status: "success", stopReason: "baseline_run", finishedAt: at(5) })).toBe(false);
      expect(await s.get(p, r.runId)).toEqual(ended);
    });
    it("pruneSteps drops step rows that ended before the cut, at most limit, and keeps newer ones", async () => {
      const s = make(), p = fresh(), r = start(p, { startedAt: new Date("1999-01-01T00:00:00Z") });
      const old = new Date("1999-01-01T00:05:00Z");
      await s.start(r);
      await s.putSteps(p, r.runId, [
        { stepId: "a", attempt: 1, status: "success", startedAt: old, endedAt: old },
        { stepId: "b", attempt: 1, status: "canceled" }, // no times: the run's start decides
        { stepId: "c", attempt: 1, status: "success", startedAt: old, endedAt: at(0) },
      ]);
      const before = new Date("1999-01-02T00:00:00Z");
      expect(await s.pruneSteps({ before, limit: 1 })).toBe(1);
      expect(await s.pruneSteps({ before, limit: 1000 })).toBeGreaterThanOrEqual(1);
      expect((await s.steps(p, r.runId)).map((x) => x.stepId)).toEqual(["c"]);
    });
    it("list returns this project's runs newest first, honours since and limit", async () => {
      const s = make(), p = fresh(), other = fresh();
      const runs = [0, 10, 20].map((m) => start(p, { startedAt: at(m) }));
      for (const r of runs) await s.start(r);
      await s.start(start(other, { startedAt: at(30) }));
      expect((await s.list(p)).map((x) => x.runId)).toEqual([runs[2]!.runId, runs[1]!.runId, runs[0]!.runId]);
      expect((await s.list(p, { since: at(10) })).map((x) => x.runId)).toEqual([runs[2]!.runId, runs[1]!.runId]);
      expect(await s.list(p, { limit: 1 })).toHaveLength(1);
    });
    it("steps round-trip in start order, and a repeated step and attempt replaces the row", async () => {
      const s = make(), p = fresh(), r = start(p);
      await s.start(r);
      await s.putSteps(p, r.runId, [
        { stepId: "plan", attempt: 1, status: "success", startedAt: at(2), endedAt: at(3) },
        { stepId: "collect", attempt: 1, status: "running", startedAt: at(1) },
      ]);
      await s.putSteps(p, r.runId, [{ stepId: "collect", attempt: 1, status: "failed", startedAt: at(1), endedAt: at(4), errorCode: "TimeoutError" }]);
      expect(await s.steps(p, r.runId)).toEqual([
        { stepId: "collect", attempt: 1, status: "failed", startedAt: at(1), endedAt: at(4), errorCode: "TimeoutError" },
        { stepId: "plan", attempt: 1, status: "success", startedAt: at(2), endedAt: at(3) },
      ]);
    });
    it("never returns or changes another project's run or steps", async () => {
      const s = make(), a = fresh(), b = fresh(), r = start(a);
      await s.start(r);
      await s.putSteps(a, r.runId, [{ stepId: "plan", attempt: 1, status: "success" }]);
      expect(await s.get(b, r.runId)).toBeUndefined();
      expect(await s.list(b)).toEqual([]);
      expect(await s.steps(b, r.runId)).toEqual([]);
      expect(await s.finish(b, r.runId, { status: "cancelled", finishedAt: at(1) })).toBe(false);
      expect(await s.resume(b, r.runId)).toBe(false);
      await s.putSteps(b, r.runId, [{ stepId: "evil", attempt: 1, status: "success" }]);
      expect(await s.start({ ...r, projectId: b })).toEqual({ created: false });
      expect(await s.get(a, r.runId)).toMatchObject({ projectId: a, status: "running" });
      expect((await s.steps(a, r.runId)).map((x) => x.stepId)).toEqual(["plan"]);
      expect(await s.cost(b, r.runId)).toBeUndefined();
    });
    it("putSteps on a run that does not exist writes nothing", async () => {
      const s = make(), p = fresh();
      await s.putSteps(p, "run-missing", [{ stepId: "plan", attempt: 1, status: "success" }]);
      expect(await s.steps(p, "run-missing")).toEqual([]);
    });
    it("refuses free text where only an id or an enum may go", async () => {
      const s = make(), p = fresh(), r = start(p);
      await s.start(r);
      await expect(s.finish(p, r.runId, { status: "failed", stopReason: "Cannot read properties of undefined", finishedAt: at(1) })).rejects.toThrow();
      await expect(s.putSteps(p, r.runId, [{ stepId: "plan", attempt: 1, status: "failed", errorCode: "fetch failed: https://a.example/x" }])).rejects.toThrow();
      await expect(s.finish(p, r.runId, { status: "failed", counts: { reasons: { "a founder idea": 1 } }, finishedAt: at(1) })).rejects.toThrow();
      await expect(s.finish(p, r.runId, { status: "failed", counts: { reasons: { stale: -1 } }, finishedAt: at(1) })).rejects.toThrow();
      await expect(s.finish(p, r.runId, { status: "failed", counts: { note: { x: 1 } } as never, finishedAt: at(1) })).rejects.toThrow();
      await expect(s.start(start(p, { trigger: "cron" as never }))).rejects.toThrow();
      await expect(s.finish(p, r.runId, { status: "running" as never, finishedAt: at(1) })).rejects.toThrow();
      await expect(s.putSteps(p, r.runId, [{ stepId: "plan", attempt: 1, status: "done" as never }])).rejects.toThrow();
      await expect(s.start(start(p, { runKind: "k".repeat(41) }))).rejects.toThrow();
      await expect(s.get("", r.runId)).rejects.toThrow();
      expect(await s.get(p, r.runId)).toMatchObject({ status: "running", counts: {} });
    });
  });
}

contract("memory run store", () => memoryRunStore());

describe("memory run store costs", () => {
  it("reads costs only from the source it was given, per project", async () => {
    const s = memoryRunStore({ costs: (p, id) => (p === "pa" && id === "r1" ? { usd: 0.5, inputTokens: 10, outputTokens: 5, modelCalls: 1, pages: 2, paidCalls: 0 } : undefined) });
    expect(await s.cost("pa", "r1")).toEqual({ usd: 0.5, inputTokens: 10, outputTokens: 5, modelCalls: 1, pages: 2, paidCalls: 0 });
    expect(await s.cost("pb", "r1")).toBeUndefined();
    expect(await memoryRunStore().cost("pa", "r1")).toBeUndefined();
  });
});

describe.skipIf(!pool)("postgres run store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg run store", () => pgRunStore(pool!));

  it("cost sums this project's spend rows tagged with the run id, from the run_costs view", async () => {
    const s = pgRunStore(pool!), a = fresh(), b = fresh(), r = start(a);
    await s.start(r);
    const ins = (p: string, kind: string, usd: number, i = 0, o = 0) => pool!.query(
      "INSERT INTO app.spend_events (project_id, run_kind, run_id, kind, input_tokens, output_tokens, usd, at, wf_run_id) VALUES ($1,'listener','hold-1',$2,$3,$4,$5,$6,$7)",
      [p, kind, i, o, usd, T0, r.runId]);
    await ins(a, "model", 0.1, 100, 20); await ins(a, "model", 0.2, 50, 10); await ins(a, "page", 0); await ins(a, "paid", 0.05);
    await ins(b, "model", 9); // another project tagging the same id never shows up in A's cost
    expect(await s.cost(a, r.runId)).toEqual({ usd: 0.35, inputTokens: 150, outputTokens: 30, modelCalls: 2, pages: 1, paidCalls: 1 });
    expect(await s.cost(a, "run-none")).toBeUndefined();
  });

  afterAll(async () => {
    await pool!.query("DELETE FROM app.runs WHERE project_id = ANY($1)", [projects]); // run_steps go by cascade
    await pool!.query("DELETE FROM app.spend_events WHERE project_id = ANY($1)", [projects]);
    await pool!.end();
  });
});
