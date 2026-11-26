// H19: the abandon sweep. A run whose process died stays `running` in app.runs and blocks the project delete; the sweep marks it
// `abandoned` once it has made no progress for the threshold, and frees its spend hold. These cases use the memory stores and a fake pool
// (no database, DATABASE_URL unset); the Postgres cases are in harness-abandon-pg.test.ts.
import { readFileSync } from "node:fs";
import type pg from "pg";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ABANDON_STOP_REASON, abandonAfterMsFromEnv, startAbandonSweeper, sweepAbandoned } from "../src/harness/abandon";
import type { RunStart } from "../src/harness/store";
import { memoryRunStore } from "../src/harness/store-memory";
import { RunInProgress, deleteProjectData } from "../src/privacy/delete";
import { isReasonId } from "../src/reasons";
import { memorySpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-18T10:00:00.000Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const MIN = 60_000;
let n = 0;
const start = (projectId: string, over: Partial<RunStart> = {}): RunStart => ({
  runId: `run-${++n}`, projectId, workflowId: "listenerRun", runKind: "listener", trigger: "schedule", startedAt: T0, ...over,
});
/** A memory run store on a clock the test moves. */
function stores() {
  let now = T0;
  const runs = memoryRunStore({ clock: () => now });
  return { runs, setNow: (d: Date) => { now = d; }, clock: () => now };
}

describe("abandon threshold from the environment", () => {
  it("is 30 minutes by default", () => {
    expect(abandonAfterMsFromEnv({})).toBe(30 * MIN);
    expect(abandonAfterMsFromEnv({ RUN_ABANDON_AFTER_MINUTES: " " })).toBe(30 * MIN);
  });
  it("reads whole minutes from RUN_ABANDON_AFTER_MINUTES", () => {
    expect(abandonAfterMsFromEnv({ RUN_ABANDON_AFTER_MINUTES: "45" })).toBe(45 * MIN);
  });
  it("stops boot on a value that is not a whole number of minutes from 5 to 1440", () => {
    for (const v of ["abc", "0", "4", "1441", "12.5", "-30"]) expect(() => abandonAfterMsFromEnv({ RUN_ABANDON_AFTER_MINUTES: v }), v).toThrow(/RUN_ABANDON_AFTER_MINUTES/);
  });
  it("never echoes the bad value", () => {
    expect(() => abandonAfterMsFromEnv({ RUN_ABANDON_AFTER_MINUTES: "secret-ish" })).toThrow(expect.objectContaining({ message: expect.not.stringContaining("secret-ish") }));
  });
});

describe("abandoned_no_heartbeat", () => {
  it("is a P1 reason id, so the run row can carry it", () => { expect(isReasonId(ABANDON_STOP_REASON)).toBe(true); });
});

describe("sweepAbandoned on the memory stores", () => {
  it("marks a run with no progress past the threshold abandoned, with an end time and the stop reason", async () => {
    const s = stores(), r = start("p1");
    await s.runs.start(r);
    s.setNow(at(31));
    expect(await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN })).toMatchObject({ abandoned: 1 });
    expect(await s.runs.get("p1", r.runId)).toMatchObject({ status: "abandoned", stopReason: ABANDON_STOP_REASON, finishedAt: at(31) });
  });
  it("leaves a run that is still within the threshold running", async () => {
    const s = stores(), r = start("p1");
    await s.runs.start(r);
    s.setNow(at(29));
    expect(await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN })).toMatchObject({ abandoned: 0 });
    expect(await s.runs.get("p1", r.runId)).toMatchObject({ status: "running" });
  });
  it("counts a resume as progress: a run resumed after days waiting is not swept at once", async () => {
    const s = stores(), r = start("p1");
    await s.runs.start(r);
    await s.runs.finish("p1", r.runId, { status: "suspended", finishedAt: at(1) });
    s.setNow(at(3 * 24 * 60));
    await s.runs.resume("p1", r.runId);
    s.setNow(at(3 * 24 * 60 + 10));
    await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN });
    expect(await s.runs.get("p1", r.runId)).toMatchObject({ status: "running", attempt: 2 });
    s.setNow(at(3 * 24 * 60 + 31));
    await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN });
    expect(await s.runs.get("p1", r.runId)).toMatchObject({ status: "abandoned" });
  });
  it("counts a step write as progress", async () => {
    const s = stores(), r = start("p1");
    await s.runs.start(r);
    s.setNow(at(25));
    await s.runs.putSteps("p1", r.runId, [{ stepId: "collect", attempt: 1, status: "running", startedAt: at(25) }]);
    s.setNow(at(40));
    await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN });
    expect(await s.runs.get("p1", r.runId)).toMatchObject({ status: "running" });
  });
  it("never touches a suspended run or one that already ended", async () => {
    const s = stores();
    const ids = { suspended: start("p1"), success: start("p1"), failed: start("p1"), cancelled: start("p1") };
    for (const [st, r] of Object.entries(ids)) {
      await s.runs.start(r);
      await s.runs.finish("p1", r.runId, { status: st as "suspended", stopReason: "budget", finishedAt: at(1) });
    }
    s.setNow(at(24 * 60));
    expect(await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN })).toMatchObject({ abandoned: 0 });
    for (const [st, r] of Object.entries(ids)) expect(await s.runs.get("p1", r.runId)).toMatchObject({ status: st, stopReason: "budget" });
  });
  it("is idempotent: a second pass changes nothing and keeps the first end time", async () => {
    const s = stores(), r = start("p1");
    await s.runs.start(r);
    s.setNow(at(31));
    await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN });
    s.setNow(at(90));
    expect(await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN })).toMatchObject({ abandoned: 0 });
    expect(await s.runs.get("p1", r.runId)).toMatchObject({ status: "abandoned", finishedAt: at(31) });
  });
  it("two sweeps at once claim each stale run only once", async () => {
    const s = stores();
    const rs = [start("p1"), start("p2"), start("p2"), start("p3")];
    for (const r of rs) await s.runs.start(r);
    s.setNow(at(31));
    const release = vi.fn(async () => {});
    const d = { runs: s.runs, spend: { release }, clock: s.clock, afterMs: 30 * MIN, batch: 1 };
    const [a, b] = await Promise.all([sweepAbandoned(d), sweepAbandoned(d)]);
    expect(a.abandoned + b.abandoned).toBe(4);
    expect(release.mock.calls.map((c) => (c as unknown[])[0]).sort()).toEqual(rs.map((r) => r.runId).sort());
  });
  it("works through more stale runs than one batch", async () => {
    const s = stores();
    for (let i = 0; i < 7; i++) await s.runs.start(start(`p${i}`));
    s.setNow(at(31));
    expect(await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN, batch: 3 })).toMatchObject({ abandoned: 7 });
  });
  it("releases the spend hold held under the run id or the module run id, and no other run's hold", async () => {
    const s = stores(), spend = memorySpendStore();
    const dead = start("p1", { moduleRunId: "lr_dead" }), alive = start("p1", { startedAt: at(20) });
    await s.runs.start(dead); await s.runs.start(alive);
    const hold = (runId: string, usd: number) => spend.hold({ runId, projectId: "p1", usd, day: "2026-11-18", projectDayCapUsd: 100, totalDayCapUsd: 1000, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: T0, ttlMs: 60 * MIN });
    await hold(dead.runId, 2); await hold("lr_dead", 2); await hold(alive.runId, 1);
    expect(await hold("probe", 0.5)).toEqual({ ok: false, reason: "monthly_cap" }); // 5 of 5 held
    s.setNow(at(31));
    expect(await sweepAbandoned({ runs: s.runs, spend, clock: s.clock, afterMs: 30 * MIN })).toEqual({ abandoned: 1, releaseFailed: 0 });
    expect(await hold("probe", 4)).toEqual({ ok: true }); // 4 freed, the live run's 1 is still held
    expect(await hold("probe", 4.5)).toEqual({ ok: false, reason: "monthly_cap" });
  });
  it("still abandons the run when a release fails, and counts the failure", async () => {
    const s = stores(), r = start("p1");
    await s.runs.start(r);
    s.setNow(at(31));
    const spend = { release: async () => { throw new Error("db down"); } };
    expect(await sweepAbandoned({ runs: s.runs, spend, clock: s.clock, afterMs: 30 * MIN })).toEqual({ abandoned: 1, releaseFailed: 1 });
    expect(await s.runs.get("p1", r.runId)).toMatchObject({ status: "abandoned" });
  });
});

/** A fake pool whose app.runs guard reads the memory store: the delete refuses while the project has a running row. */
function poolOn(runs: ReturnType<typeof memoryRunStore>) {
  const client = {
    query: async (s: string, a?: unknown[]) => {
      if (s.startsWith("SELECT 1 FROM app.runs ")) return { rowCount: (await runs.list(a![0] as string)).some((r) => r.status === a![1]) ? 1 : 0, rows: [] };
      if (s.startsWith("INSERT INTO app.data_requests")) return { rowCount: 1, rows: [{ id: 9 }] };
      return { rowCount: 0, rows: [] };
    },
    release: () => {},
  };
  return { connect: async () => client, query: async () => ({ rowCount: 0, rows: [] }) } as unknown as pg.Pool;
}

describe("project delete after the sweep (fake pool, no database)", () => {
  it("is refused while a dead run is still running, and goes ahead once the sweep has abandoned it", async () => {
    const s = stores(), r = start("p-del");
    await s.runs.start(r);
    await expect(deleteProjectData(poolOn(s.runs), "p-del")).rejects.toBeInstanceOf(RunInProgress);
    s.setNow(at(31));
    await sweepAbandoned({ runs: s.runs, clock: s.clock, afterMs: 30 * MIN });
    expect((await deleteProjectData(poolOn(s.runs), "p-del")).receiptId).toBe(9);
  });
});

describe("startAbandonSweeper", () => {
  afterEach(() => { vi.useRealTimers(); });
  it("is started at server boot, with the threshold read before the server starts", () => {
    const boot = readFileSync(new URL("../src/mastra/index.ts", import.meta.url), "utf8");
    expect(boot).toMatch(/^const abandonAfterMs = abandonAfterMsFromEnv\(process\.env\);/m);
    expect(boot).toMatch(/^startAbandonSweeper\(\{ runs: runStore, spend: pgSpendStore\(pool\), clock: \(\) => new Date\(\), afterMs: abandonAfterMs \}\);/m);
  });
  it("sweeps once at boot, then on the interval, and logs counts only", async () => {
    vi.useFakeTimers({ now: at(31) });
    const s = memoryRunStore({ clock: () => new Date() });
    const r = start("p1", { moduleRunId: "lr_9" });
    await s.start(r);
    const lines: string[] = [];
    const stop = startAbandonSweeper({ runs: s, clock: () => new Date(), afterMs: 30 * MIN }, { everyMs: 5 * MIN, log: (l) => lines.push(l) });
    await vi.advanceTimersByTimeAsync(0);
    expect(await s.get("p1", r.runId)).toMatchObject({ status: "abandoned" });
    expect(lines).toEqual([JSON.stringify({ event: "run_abandon_sweep", abandoned: 1, releaseFailed: 0 })]);
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(lines).toHaveLength(2);
    stop();
    await vi.advanceTimersByTimeAsync(20 * MIN);
    expect(lines).toHaveLength(2);
    expect(lines.join("")).not.toMatch(/p1|run-|lr_9/);
  });
  it("logs a failed pass without the error text and keeps going", async () => {
    vi.useFakeTimers({ now: T0 });
    const runs = { abandonStale: vi.fn(async () => { throw new Error("connection to user@example.com refused"); }) };
    const lines: string[] = [];
    const stop = startAbandonSweeper({ runs, clock: () => new Date(), afterMs: 30 * MIN }, { everyMs: MIN, log: (l) => lines.push(l) });
    await vi.advanceTimersByTimeAsync(MIN);
    stop();
    expect(lines).toEqual([JSON.stringify({ event: "run_abandon_sweep", failed: true }), JSON.stringify({ event: "run_abandon_sweep", failed: true })]);
  });
  it("does not start a pass while the last one is still running", async () => {
    vi.useFakeTimers({ now: T0 });
    let open = 0, most = 0;
    const runs = { abandonStale: vi.fn(async () => { open++; most = Math.max(most, open); await new Promise((r) => setTimeout(r, 3 * MIN)); open--; return []; }) };
    const stop = startAbandonSweeper({ runs, clock: () => new Date(), afterMs: 30 * MIN }, { everyMs: MIN, log: () => {} });
    await vi.advanceTimersByTimeAsync(10 * MIN);
    stop();
    expect(most).toBe(1);
  });
});
