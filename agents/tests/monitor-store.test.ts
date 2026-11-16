import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { memoryMonitorStore, pgMonitorStore, type MonitorStore, type Snapshot } from "../src/monitor/run-store";
import { rid } from "./helpers/monitor-fakes";

const T = (iso: string) => new Date(iso);
const snap = (r = false): Snapshot => ({ themes: { mth_aaaaaaaaaaaaaaaaaaaa: { recurring: r, growing: false, items14: 5, days: 3, sources: 3, items7: 5, prev7: 0 } }, vis: { dropping: false, entered: [] } });

function contract(name: string, make: () => { store: MonitorStore; project: () => string }) {
  describe(`${name} monitor run and alert store`, () => {
    it("one run per project and day; a second claim is a duplicate; a failed run is taken over", async () => {
      const { store, project } = make(); const p = project();
      const a = await store.claimRun({ projectId: p, runKey: `${p}:2026-11-10`, day: "2026-11-10", now: T("2026-11-10T09:00:00Z") });
      expect(a).toMatchObject({ kind: "new", attempt: 1 });
      expect(await store.claimRun({ projectId: p, runKey: `${p}:2026-11-10`, day: "2026-11-10", now: T("2026-11-10T09:01:00Z") })).toMatchObject({ kind: "duplicate", status: "running" });
      await store.finishRun(p, a.runId, { status: "failed", stopReason: "step_error", counts: {}, costUsd: null, now: T("2026-11-10T09:02:00Z") });
      expect(await store.claimRun({ projectId: p, runKey: `${p}:2026-11-10`, day: "2026-11-10", now: T("2026-11-10T09:03:00Z") })).toMatchObject({ kind: "resumed", runId: a.runId, attempt: 2 });
    });
    it("a run still 'running' after the stale time is taken over, a fresh one is not", async () => {
      const { store, project } = make(); const p = project();
      const a = await store.claimRun({ projectId: p, runKey: `${p}:k`, day: "2026-11-10", now: T("2026-11-10T09:00:00Z") });
      expect((await store.claimRun({ projectId: p, runKey: `${p}:k`, day: "2026-11-10", now: T("2026-11-10T09:10:00Z") })).kind).toBe("duplicate");
      expect(await store.claimRun({ projectId: p, runKey: `${p}:k`, day: "2026-11-10", now: T("2026-11-10T09:45:00Z") })).toMatchObject({ kind: "resumed", runId: a.runId });
    });
    it("the last snapshot is the latest finished run before the day, and only a done run has one", async () => {
      const { store, project } = make(); const p = project();
      expect(await store.lastSnapshot(p, "2026-11-20")).toBeUndefined();
      for (const [d, ok] of [["2026-11-10", true], ["2026-11-12", true], ["2026-11-14", false]] as const) {
        const r = await store.claimRun({ projectId: p, runKey: `${p}:${d}`, day: d, now: T(`${d}T09:00:00Z`) });
        await store.finishRun(p, r.runId, { status: ok ? "done" : "failed", counts: { x: 1 }, costUsd: 0.001, snapshot: ok ? snap(d === "2026-11-12") : undefined, now: T(`${d}T09:05:00Z`) });
      }
      expect((await store.lastSnapshot(p, "2026-11-20"))!.themes.mth_aaaaaaaaaaaaaaaaaaaa!.recurring).toBe(true);
      expect((await store.lastSnapshot(p, "2026-11-12"))!.themes.mth_aaaaaaaaaaaaaaaaaaaa!.recurring).toBe(false);
      expect(await store.lastSnapshot(p, "2026-11-10")).toBeUndefined();
      expect(await store.lastSnapshot(project(), "2026-11-20")).toBeUndefined(); // another project
    });
    it("an alert is stored once per rule, subject and day; suppressed ones do not set the cooldown clock", async () => {
      const { store, project } = make(); const p = project();
      const run = await store.claimRun({ projectId: p, runKey: `${p}:r`, day: "2026-11-10", now: T("2026-11-10T09:00:00Z") });
      const base = { projectId: p, runId: run.runId, rule: "theme_recurring" as const, subjectKind: "theme" as const, subjectId: "mth_aaaaaaaaaaaaaaaaaaaa", day: "2026-11-10", before: { days: 2 }, after: { days: 3 }, evidenceIds: [], now: T("2026-11-10T09:01:00Z") };
      const a = await store.insertAlert({ ...base, status: "suppressed", reason: "cooldown" });
      expect(a.created).toBe(true);
      expect(await store.insertAlert({ ...base, status: "routed" })).toEqual({ id: a.id, created: false });
      expect(await store.lastAlertDay(p, "theme_recurring", base.subjectId)).toBeUndefined();
      await store.insertAlert({ ...base, day: "2026-11-11", status: "routed" });
      expect(await store.lastAlertDay(p, "theme_recurring", base.subjectId)).toBe("2026-11-11");
      expect((await store.listAlerts(p, { status: "routed" })).map((x) => x.day)).toEqual(["2026-11-11"]);
      expect((await store.listAlerts(p)).map((x) => x.day)).toEqual(["2026-11-11", "2026-11-10"]);
    });
    it("alerts belong to their project", async () => {
      const { store, project } = make(); const p = project(), q = project();
      const run = await store.claimRun({ projectId: p, runKey: `${p}:r`, day: "2026-11-10", now: T("2026-11-10T09:00:00Z") });
      const { id } = await store.insertAlert({ projectId: p, runId: run.runId, rule: "visibility_drop", subjectKind: "entity", subjectId: "ent_x", day: "2026-11-10", before: {}, after: {}, evidenceIds: [], status: "routed", now: T("2026-11-10T09:01:00Z") });
      expect(await store.getAlert(q, id)).toBeUndefined();
      expect(await store.listAlerts(q)).toEqual([]);
      expect(await store.getAlert(p, id)).toMatchObject({ rule: "visibility_drop", status: "routed" });
      await expect(store.insertAlert({ projectId: q, runId: run.runId, rule: "visibility_drop", subjectKind: "entity", subjectId: "ent_x", day: "2026-11-10", before: {}, after: {}, evidenceIds: [], status: "routed", now: T("2026-11-10T09:01:00Z") })).rejects.toThrow();
    });
  });
}

contract("memory", () => ({ store: memoryMonitorStore(), project: () => `test-mon-${rid()}` }));
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("monitor run store (postgres)", () => {
  contract("pg", () => ({ store: pgMonitorStore(pool!), project: () => { const p = `test-mon-${rid()}`; created.push(p); return p; } }));
  afterAll(async () => {
    for (const t of ["monitor_alerts", "monitor_runs"]) await pool!.query(`DELETE FROM app.${t} WHERE project_id = ANY($1)`, [created]);
    await pool!.end();
  });
});
