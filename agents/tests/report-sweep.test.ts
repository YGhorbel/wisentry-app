// A report whose process died stays `running` in app.reports; the stale-report sweep closes it `failed` with the H19 reason and frees its
// spend hold (keyed by the report id). Memory stores and a fake pool only: no database.
import type pg from "pg";
import { describe, expect, it } from "vitest";
import { ABANDON_STOP_REASON } from "../src/harness/abandon";
import { memoryReportStore, pgReportStore } from "../src/report/store";
import { startStaleReportSweeper, sweepStaleReports } from "../src/report/sweep";
import { memorySpendStore } from "../src/spend/store";

const T0 = new Date("2026-11-18T10:00:00.000Z");
const MIN = 60_000;
const at = (min: number) => new Date(T0.getTime() + min * MIN);

describe("sweepStaleReports", () => {
  it("fails reports with no progress past the threshold, releases their holds, and counts only", async () => {
    let now = T0;
    const reports = memoryReportStore({ clock: () => now });
    const spend = memorySpendStore();
    const dead = await reports.startReport({ projectId: "p1", insightRunIds: [], now: T0 });
    await spend.hold({ runId: dead, projectId: "p1", usd: 4.9, day: "2026-11-18", projectDayCapUsd: 50, totalDayCapUsd: 50, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now: T0, ttlMs: 3600_000 });
    now = at(20);
    const alive = await reports.startReport({ projectId: "p1", insightRunIds: [], now });
    now = at(31);
    const counts = await sweepStaleReports({ reports, spend, clock: () => now, afterMs: 30 * MIN });
    expect(counts).toEqual({ closed: 1, releaseFailed: 0 });
    expect((await reports.getReport("p1", dead))?.status).toBe("failed");
    expect((await reports.getReport("p1", dead))?.gaps).toEqual([{ reason: ABANDON_STOP_REASON }]);
    expect((await reports.getReport("p1", alive))?.status).toBe("running");
    // The dead report's hold is gone, so the month cap is free again.
    expect((await spend.hold({ runId: "next", projectId: "p1", usd: 4.9, day: "2026-11-18", projectDayCapUsd: 50, totalDayCapUsd: 50, month: "2026-11", projectCapUsd: 5, totalCapUsd: 50, now, ttlMs: 1000 })).ok).toBe(true);
  });
  it("a failed release is counted, never thrown", async () => {
    const reports = memoryReportStore({ clock: () => T0 });
    await reports.startReport({ projectId: "p1", insightRunIds: [], now: T0 });
    const counts = await sweepStaleReports({ reports, spend: { release: async () => { throw new Error("down"); } }, clock: () => at(60), afterMs: 30 * MIN });
    expect(counts).toEqual({ closed: 1, releaseFailed: 1 });
  });
  it("the sweeper logs counts only, and a failing pass logs no error text", async () => {
    const lines: string[] = [];
    const reports = memoryReportStore({ clock: () => T0 });
    await reports.startReport({ projectId: "secret-project", insightRunIds: [], now: T0 });
    const stop = startStaleReportSweeper({ reports, clock: () => at(60), afterMs: 30 * MIN }, { everyMs: 60_000, log: (l) => lines.push(l) });
    await new Promise((r) => setTimeout(r, 10));
    stop();
    expect(lines).toEqual([JSON.stringify({ event: "report_stale_sweep", closed: 1, releaseFailed: 0 })]);
    const failing = { ...reports, closeStale: async () => { throw new Error("postgres://user:pw@host failed"); } };
    const stop2 = startStaleReportSweeper({ reports: failing, clock: () => at(60), afterMs: 30 * MIN }, { everyMs: 60_000, log: (l) => lines.push(l) });
    await new Promise((r) => setTimeout(r, 10));
    stop2();
    expect(lines[1]).toBe(JSON.stringify({ event: "report_stale_sweep", failed: true }));
  });
});

describe("pgReportStore.closeStale", () => {
  it("is one conditional UPDATE on running rows, judged by the last section save, skipping rows another sweep holds", async () => {
    const calls: Array<{ text: string; params: unknown[] }> = [];
    const pool = { query: async (text: string, params: unknown[] = []) => { calls.push({ text, params }); return { rows: [{ project_id: "p1", id: "rpt_aaaaaaaaaaaaaaaaaaaa" }], rowCount: 1 }; } } as unknown as pg.Pool;
    const out = await pgReportStore(pool).closeStale({ before: at(-30), now: T0, reason: ABANDON_STOP_REASON, limit: 50 });
    expect(out).toEqual([{ projectId: "p1", reportId: "rpt_aaaaaaaaaaaaaaaaaaaa" }]);
    expect(calls).toHaveLength(1);
    const sql = calls[0]!.text.replace(/\s+/g, " ");
    expect(sql).toMatch(/^UPDATE app\.reports/);
    expect(sql).toMatch(/status = 'running'/);
    expect(sql).toMatch(/max\(s\.saved_at\)/);
    expect(sql).toMatch(/FOR UPDATE SKIP LOCKED/);
    expect(sql).toMatch(/RETURNING r\.project_id, r\.id/);
    expect(calls[0]!.params).toContain(50);
  });
});
