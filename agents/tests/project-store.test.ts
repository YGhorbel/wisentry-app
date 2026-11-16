import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { memoryProjectStore, pgProjectStore, type ProjectStore } from "../src/projects/store";

const rid = () => Math.random().toString(36).slice(2, 10);
function contract(name: string, make: () => { store: ProjectStore; project: string; user: string }) {
  describe(name, () => {
    it("the first claim wins and later claims see the winner", async () => {
      const { store, project, user } = make();
      expect(await store.owner(project)).toBeUndefined();
      expect(await store.claim(project, user)).toBe(user);
      expect(await store.claim(project, `${user}-b`)).toBe(user);
      expect(await store.owner(project)).toBe(user);
    });
    it("consent is per version, can be withdrawn and given again", async () => {
      const { store, user } = make();
      const t = new Date();
      expect(await store.hasConsent(user, "privacy", "v1")).toBe(false);
      await store.grantConsent(user, "privacy", "v1", t);
      expect(await store.hasConsent(user, "privacy", "v1")).toBe(true);
      expect(await store.hasConsent(user, "privacy", "v2")).toBe(false);
      await store.withdrawConsent(user, "privacy", t);
      expect(await store.hasConsent(user, "privacy", "v1")).toBe(false);
      await store.grantConsent(user, "privacy", "v1", t);
      expect(await store.hasConsent(user, "privacy", "v1")).toBe(true);
    });
  });
}
contract("memory project store", () => ({ store: memoryProjectStore(), project: `test-proj-${rid()}`, user: `u-${rid()}` }));
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const projects: string[] = [], users: string[] = [];
describe.skipIf(!pool)("postgres project store (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", () => { const project = `test-proj-${rid()}`, user = `u-${rid()}`; projects.push(project); users.push(user, `${user}-b`); return { store: pgProjectStore(pool!), project, user }; });
  afterAll(async () => {
    await pool!.query("DELETE FROM app.projects WHERE id = ANY($1)", [projects]);
    await pool!.query("DELETE FROM app.consents WHERE user_id = ANY($1)", [users]);
    await pool!.end();
  });
});
