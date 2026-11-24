import { randomBytes } from "node:crypto";
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { memoryDigestPrefStore, pgDigestPrefStore, type DigestPrefStore } from "../src/digest/store";

const rid = () => randomBytes(6).toString("hex");

function contract(name: string, make: () => DigestPrefStore, ids: string[]) {
  describe(name, () => {
    it("a project is opted in until its owner opts out, and opting out twice is fine", async () => {
      const store = make(), p = `proj-t-${rid()}`;
      ids.push(p);
      expect(await store.optedOut(p)).toBe(false);
      await store.setOptOut(p, new Date("2026-11-24T09:00:00Z"));
      await store.setOptOut(p, new Date("2026-11-25T09:00:00Z"));
      expect(await store.optedOut(p)).toBe(true);
      expect(await store.optedOut(`proj-t-${rid()}`)).toBe(false);
    });
  });
}

contract("memory digest prefs", memoryDigestPrefStore, []);

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 2 }) : null;
const created: string[] = [];
describe.skipIf(!pool)("postgres digest prefs (needs DATABASE_URL and the migrated schema)", () => {
  contract("pg", () => pgDigestPrefStore(pool!), created);
  afterAll(async () => { await pool!.query("DELETE FROM app.digest_prefs WHERE project_id = ANY($1)", [created]); await pool!.end(); });
});
