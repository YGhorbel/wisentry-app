import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { memoryLeases, pgLeases, type Leases } from "../src/lease";

const rid = () => Math.random().toString(36).slice(2, 10);
const T0 = new Date("2026-11-11T07:00:00Z");
const at = (ms: number) => new Date(T0.getTime() + ms);

function contract(name: string, make: () => { leases: Leases; project: string }) {
  describe(name, () => {
    it("lets one holder in and blocks a second while the lease is live", async () => {
      const { leases, project } = make();
      expect(await leases.acquire(project, "visibilityRun", "run-1", 60_000, T0)).toBe(true);
      expect(await leases.acquire(project, "visibilityRun", "run-2", 60_000, at(1_000))).toBe(false);
    });
    it("lets the same holder re-acquire", async () => {
      const { leases, project } = make();
      await leases.acquire(project, "w", "run-1", 60_000, T0);
      expect(await leases.acquire(project, "w", "run-1", 60_000, at(1_000))).toBe(true);
    });
    it("takes over an expired lease", async () => {
      const { leases, project } = make();
      await leases.acquire(project, "w", "run-1", 60_000, T0);
      expect(await leases.acquire(project, "w", "run-2", 60_000, at(61_000))).toBe(true);
      expect(await leases.renew(project, "w", "run-1", 60_000, at(62_000))).toBe(false); // the old holder lost it
    });
    it("keeps workflows and projects apart", async () => {
      const { leases, project } = make();
      await leases.acquire(project, "w1", "run-1", 60_000, T0);
      expect(await leases.acquire(project, "w2", "run-2", 60_000, T0)).toBe(true);
      expect(await leases.acquire(`${project}-other`, "w1", "run-3", 60_000, T0)).toBe(true);
    });
    it("renews only for the holder and frees on release", async () => {
      const { leases, project } = make();
      await leases.acquire(project, "w", "run-1", 60_000, T0);
      expect(await leases.renew(project, "w", "run-1", 60_000, at(30_000))).toBe(true);
      expect(await leases.renew(project, "w", "run-9", 60_000, at(30_000))).toBe(false);
      await leases.release(project, "w", "run-9"); // not the holder: no effect
      expect(await leases.acquire(project, "w", "run-2", 60_000, at(31_000))).toBe(false);
      await leases.release(project, "w", "run-1");
      expect(await leases.acquire(project, "w", "run-2", 60_000, at(31_000))).toBe(true);
    });
  });
}

contract("memory leases", () => ({ leases: memoryLeases(), project: `test-lease-${rid()}` }));

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("postgres leases (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", () => {
    const project = `test-lease-${rid()}`;
    created.push(project, `${project}-other`);
    return { leases: pgLeases(pool!), project };
  });
  afterAll(async () => {
    await pool!.query("DELETE FROM app.project_leases WHERE project_id = ANY($1)", [created]);
    await pool!.end();
  });
});
