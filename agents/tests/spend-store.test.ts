import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { memorySpendStore, type SpendStore } from "../src/spend/store";
import { pgSpendStore } from "../src/spend/store-pg";

const rid = () => Math.random().toString(36).slice(2, 10);
const T0 = new Date("2026-11-15T10:00:00Z");
const ev = (projectId: string, usd: number, at = T0) => ({ projectId, runKind: "report", runId: `run-${rid()}`, kind: "model" as const, modelId: "bedrock/deepseek.v3.2", inputTokens: 100, outputTokens: 50, usd, at });
const hold = (runId: string, projectId: string, usd: number, projectCapUsd = 5, totalCapUsd = 1e9) => ({ runId, projectId, usd, month: "2026-11", projectCapUsd, totalCapUsd, now: T0, ttlMs: 3_600_000 });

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
