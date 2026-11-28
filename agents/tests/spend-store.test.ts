import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { memorySpendStore, type SpendStore } from "../src/spend/store";
import { pgSpendStore } from "../src/spend/store-pg";

const rid = () => Math.random().toString(36).slice(2, 10);
const T0 = new Date("2026-11-15T10:00:00Z");
const ev = (projectId: string, usd: number, at = T0) => ({ projectId, runKind: "report", runId: `run-${rid()}`, kind: "model" as const, modelId: "bedrock/deepseek.v3.2", inputTokens: 100, outputTokens: 50, usd, at });
const hold = (runId: string, projectId: string, usd: number, projectCapUsd = 5, totalCapUsd = 1e9, day: { project?: number; total?: number; now?: Date } = {}) => {
  const now = day.now ?? T0;
  return { runId, projectId, usd, day: now.toISOString().slice(0, 10), projectDayCapUsd: day.project ?? 1e9, totalDayCapUsd: day.total ?? 1e9, month: "2026-11", projectCapUsd, totalCapUsd, now, ttlMs: 3_600_000 };
};

function contract(name: string, make: () => { store: SpendStore; project: string }) {
  describe(name, () => {
    it("sums a project's month and keeps months and projects apart", async () => {
      const { store, project } = make();
      await store.append(ev(project, 1.25)); await store.append(ev(project, 0.5));
      await store.append(ev(project, 9, new Date("2026-10-31T23:59:59Z")));
      await store.append(ev(`${project}-other`, 3));
      expect(await store.monthSpend(project, "2026-11")).toBeCloseTo(1.75, 6);
      expect(await store.monthSpend(project, "2026-10")).toBeCloseTo(9, 6);
      expect(await store.totalSpend("2026-11")).toBeGreaterThanOrEqual(4.75);
    });
    it("stores no text: an event holds ids and numbers only", async () => {
      const { store, project } = make();
      await store.append(ev(project, 0.1));
      expect(Object.keys((await store.events(project))[0]!).sort()).toEqual(["at", "inputTokens", "kind", "modelId", "outputTokens", "projectId", "runId", "runKind", "usd"]);
    });
    it("holds are atomic against spend and other holds, replace per run, and free on release", async () => {
      const { store, project } = make();
      await store.append(ev(project, 4));
      expect(await store.hold(hold("a", project, 0.6))).toEqual({ ok: true });
      expect(await store.hold(hold("b", project, 0.6))).toEqual({ ok: false, reason: "monthly_cap" });
      expect(await store.hold(hold("a", project, 0.9))).toEqual({ ok: true }); // re-holding the same run replaces its hold
      await store.release("a");
      expect(await store.hold(hold("b", project, 0.9))).toEqual({ ok: true });
      await store.release("b");
    });
    it("applies the total cap across projects", async () => {
      const { store, project } = make();
      const total = await store.totalSpend("2026-11");
      expect(await store.hold(hold("t1", project, 1, 100, total + 0.5))).toEqual({ ok: false, reason: "total_cap" });
    });
    it("keeps a per-project limit", async () => {
      const { store, project } = make();
      expect(await store.limit(project)).toBeUndefined();
      await store.setLimit(project, 12.5); await store.setLimit(project, 20);
      expect(await store.limit(project)).toBe(20);
    });

    // H20 (ADR #158 D3): the per-day caps, UTC day, inside the same hold.
    it("sums a project's UTC day and keeps days and projects apart", async () => {
      const { store, project } = make();
      await store.append(ev(project, 0.4)); await store.append(ev(project, 0.2, new Date("2026-11-15T23:59:59.999Z")));
      await store.append(ev(project, 7, new Date("2026-11-16T00:00:00.000Z"))); // the next UTC day
      await store.append(ev(`${project}-other`, 0.3));
      expect(await store.daySpend(project, "2026-11-15")).toBeCloseTo(0.6, 6);
      expect(await store.daySpend(project, "2026-11-16")).toBeCloseTo(7, 6);
      expect(await store.totalDaySpend("2026-11-15")).toBeGreaterThanOrEqual(0.9);
    });
    it("refuses a hold over the project day cap with day_cap, and passes a hold that lands exactly on it", async () => {
      const { store, project } = make();
      await store.append(ev(project, 0.25));
      expect(await store.hold(hold("d1", project, 0.8, 5, 1e9, { project: 1 }))).toEqual({ ok: false, reason: "day_cap" });
      expect(await store.hold(hold("d1", project, 0.75, 5, 1e9, { project: 1 }))).toEqual({ ok: true }); // 0.25 + 0.75 = 1.00
      await store.release("d1");
    });
    it("counts live holds toward the day: a second report hold does not fit under $1", async () => {
      const { store, project } = make();
      expect(await store.hold(hold("r1", project, 0.75, 5, 1e9, { project: 1 }))).toEqual({ ok: true });
      expect(await store.hold(hold("r2", project, 0.75, 5, 1e9, { project: 1 }))).toEqual({ ok: false, reason: "day_cap" });
      await store.release("r1");
      expect(await store.hold(hold("r2", project, 0.75, 5, 1e9, { project: 1 }))).toEqual({ ok: true });
      await store.release("r2");
    });
    it("refuses with total_day_cap when today's spend across projects would pass the total day cap", async () => {
      const { store, project } = make();
      const today = await store.totalDaySpend("2026-11-15");
      expect(await store.hold(hold("t2", project, 0.5, 5, 1e9, { project: 1, total: today + 0.4 }))).toEqual({ ok: false, reason: "total_day_cap" });
    });
    it("checks the total day cap before the project day cap: both full is total_day_cap (H21c)", async () => {
      const { store, project } = make();
      await store.append(ev(project, 1)); // the project at $1 of its $1
      const today = await store.totalDaySpend("2026-11-15"); // and all projects at the total day cap
      expect(await store.hold(hold("c1", project, 0.1, 5, 1e9, { project: 1, total: today }))).toEqual({ ok: false, reason: "total_day_cap" });
    });
    it("checks the day caps before the month caps", async () => {
      const { store, project } = make();
      await store.append(ev(project, 4.9)); // over the day and nearly at the month cap
      expect(await store.hold(hold("o1", project, 0.5, 5, 1e9, { project: 1 }))).toEqual({ ok: false, reason: "day_cap" });
    });
    it("keeps the month checks: room left today but not this month still refuses with monthly_cap", async () => {
      const { store, project } = make();
      await store.append(ev(project, 4.8, new Date("2026-11-02T10:00:00Z")));
      expect(await store.hold(hold("m1", project, 0.5, 5, 1e9, { project: 1 }))).toEqual({ ok: false, reason: "monthly_cap" });
    });
    it("yesterday's spend does not count toward today's cap", async () => {
      const { store, project } = make();
      await store.append(ev(project, 0.9, new Date("2026-11-15T23:30:00Z")));
      const next = new Date("2026-11-16T00:00:01Z");
      expect(await store.hold(hold("n1", project, 0.75, 5, 1e9, { project: 1 }))).toEqual({ ok: false, reason: "day_cap" });
      expect(await store.hold(hold("n1", project, 0.75, 5, 1e9, { project: 1, now: next }))).toEqual({ ok: true });
      await store.release("n1");
    });
    it("keeps a per-project day limit and a raise that applies to its UTC day only", async () => {
      const { store, project } = make();
      expect(await store.dayLimit(project, "2026-11-15")).toEqual({ raiseUsd: 0 });
      await store.raiseDay(project, "2026-11-15", 1); await store.raiseDay(project, "2026-11-15", 1);
      expect(await store.dayLimit(project, "2026-11-15")).toEqual({ raiseUsd: 2 });
      expect(await store.dayLimit(project, "2026-11-16")).toEqual({ raiseUsd: 0 }); // gone the next UTC day
      await store.raiseDay(project, "2026-11-16", 1); // a raise on a new day starts again from 0
      expect(await store.dayLimit(project, "2026-11-16")).toEqual({ raiseUsd: 1 });
      await store.setDayLimit(project, 3);
      expect(await store.dayLimit(project, "2026-11-16")).toEqual({ maxUsd: 3, raiseUsd: 1 });
      expect(await store.limit(project)).toBeUndefined(); // a day-only row sets no month limit
    });
  });
}

contract("memory spend store", () => ({ store: memorySpendStore(), project: `test-spend-${rid()}` }));

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("postgres spend store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", () => {
    const project = `test-spend-${rid()}`;
    created.push(project, `${project}-other`);
    return { store: pgSpendStore(pool!), project };
  });
  it("refuses to update a spend event", async () => {
    const project = `test-spend-${rid()}`; created.push(project);
    await pgSpendStore(pool!).append(ev(project, 0.1));
    await expect(pool!.query("UPDATE app.spend_events SET usd = 0 WHERE project_id = $1", [project])).rejects.toThrow(/append-only/);
  });
  afterAll(async () => {
    await pool!.query("DELETE FROM app.spend_events WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.spend_holds WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.project_limits WHERE project_id = ANY($1)", [created]);
    await pool!.end();
  });
});
