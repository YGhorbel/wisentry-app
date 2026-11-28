// H19 on Postgres: the abandon sweep's conditional UPDATE (store-pg.ts), its hold release and the project delete it unblocks.
// Needs DATABASE_URL and the migrated schema (npm run db:migrate, through 0038); without it, it is skipped.
// The sweep reads every project, so these rows start in 2001 and the cut-off is in 2001: no real or other test row is that old.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { ABANDON_STOP_REASON, sweepAbandoned } from "../src/harness/abandon";
import type { RunStart } from "../src/harness/store";
import { pgRunStore } from "../src/harness/store-pg";
import { RunInProgress, deleteProjectData } from "../src/privacy/delete";
import { pgSpendStore } from "../src/spend/store-pg";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 4 }) : null;
const rid = () => Math.random().toString(36).slice(2, 10);
const projects: string[] = [];
const fresh = () => { const p = `pgtest-abandon-${rid()}`; projects.push(p); return p; };
const T0 = new Date("2001-01-01T00:00:00.000Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const CUT = at(60); // rows with no progress before this are stale
const NOW = at(61);
const start = (projectId: string, over: Partial<RunStart> = {}): RunStart => ({
  runId: `run-${rid()}${rid()}`, projectId, workflowId: "listenerRun", runKind: "listener", trigger: "schedule", startedAt: T0, ...over,
});
const sweep = (limit = 100) => pgRunStore(pool!).abandonStale({ before: CUT, now: NOW, stopReason: ABANDON_STOP_REASON, limit });
const mine = <T extends { projectId: string }>(rows: T[]) => rows.filter((r) => projects.includes(r.projectId));

describe.skipIf(!pool)("abandon sweep on Postgres (needs DATABASE_URL and the migrated schema)", () => {
  it("abandons a stale running run with the end time and stop reason, and leaves fresh, resumed, suspended and ended runs alone", async () => {
    const s = pgRunStore(pool!), p = fresh();
    const stale = start(p, { moduleRunId: "lr_stale" }), young = start(p, { startedAt: at(90) }), resumed = start(p), suspended = start(p), done = start(p);
    for (const r of [stale, young, resumed, suspended, done]) await s.start(r);
    await s.finish(p, resumed.runId, { status: "suspended", finishedAt: at(1) });
    await s.resume(p, resumed.runId); // heartbeat_at = now(), long after the 2001 cut-off
    await s.finish(p, suspended.runId, { status: "suspended", finishedAt: at(1) });
    await s.finish(p, done.runId, { status: "success", finishedAt: at(2) });
    expect(mine(await sweep())).toEqual([{ runId: stale.runId, projectId: p, moduleRunId: "lr_stale" }]);
    expect(await s.get(p, stale.runId)).toMatchObject({ status: "abandoned", stopReason: ABANDON_STOP_REASON, finishedAt: NOW });
    expect(await s.get(p, young.runId)).toMatchObject({ status: "running" });
    expect(await s.get(p, resumed.runId)).toMatchObject({ status: "running", attempt: 2 });
    expect(await s.get(p, suspended.runId)).toMatchObject({ status: "suspended" });
    expect(await s.get(p, done.runId)).toMatchObject({ status: "success", finishedAt: at(2) });
    expect(mine(await sweep())).toEqual([]); // idempotent
  });
  it("counts a step write as progress", async () => {
    const s = pgRunStore(pool!), p = fresh(), r = start(p);
    await s.start(r);
    await s.putSteps(p, r.runId, [{ stepId: "collect", attempt: 1, status: "running", startedAt: at(1) }]);
    await sweep();
    expect(await s.get(p, r.runId)).toMatchObject({ status: "running" });
  });
  it("two sweeps at once claim each stale run exactly once", async () => {
    const s = pgRunStore(pool!), p = fresh();
    const rs = Array.from({ length: 6 }, () => start(p));
    for (const r of rs) await s.start(r);
    const both = async () => { const out: string[] = []; for (;;) { const got = await sweep(1); if (!got.length) return out; out.push(...mine(got).map((g) => g.runId)); } };
    const [a, b] = await Promise.all([both(), both()]);
    expect([...a, ...b].sort()).toEqual(rs.map((r) => r.runId).sort());
  });
  it("releases the spend hold held under the workflow run id or the module run id", async () => {
    const s = pgRunStore(pool!), p = fresh(), r = start(p, { moduleRunId: `lr_${rid()}` }), live = start(p, { startedAt: at(90) });
    await s.start(r); await s.start(live);
    for (const id of [r.runId, r.moduleRunId!, live.runId]) {
      await pool!.query("INSERT INTO app.spend_holds (run_id, project_id, usd, expires_at) VALUES ($1,$2,0.5,now() + interval '1 hour')", [id, p]);
    }
    // Only this project's rows are swept here: a stub store narrows the global UPDATE's result to this test, the write itself is the real one.
    const runs = { abandonStale: async (o: Parameters<ReturnType<typeof pgRunStore>["abandonStale"]>[0]) => mine(await s.abandonStale({ ...o, before: CUT, now: NOW })) };
    expect(await sweepAbandoned({ runs, spend: pgSpendStore(pool!), clock: () => NOW, afterMs: 60_000 })).toMatchObject({ releaseFailed: 0 });
    const left = await pool!.query("SELECT run_id FROM app.spend_holds WHERE project_id = $1", [p]);
    expect(left.rows.map((x) => x.run_id)).toEqual([live.runId]);
  });
  it("project delete is refused while a dead run is running and goes ahead once the sweep has abandoned it", async () => {
    const s = pgRunStore(pool!), p = fresh(), r = start(p);
    await s.start(r);
    await expect(deleteProjectData(pool!, p)).rejects.toBeInstanceOf(RunInProgress);
    await sweep();
    const receipt = await deleteProjectData(pool!, p);
    expect(receipt.counts.runs).toBe(1);
    expect(await s.get(p, r.runId)).toBeUndefined();
  });
  afterAll(async () => {
    await pool!.query("DELETE FROM app.spend_holds WHERE project_id = ANY($1)", [projects]);
    await pool!.query("DELETE FROM app.runs WHERE project_id = ANY($1)", [projects]); // run_steps go by cascade
    await pool!.end();
  });
});
