// Contract tests for the project site and Search Console property columns (0029): the same cases run on the memory store and on Postgres.
// The Postgres half needs DATABASE_URL and the migrated schema (npm run db:migrate); without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { memoryProjectStore, pgProjectStore, type ProjectStore } from "../src/projects/store";

const rid = () => Math.random().toString(36).slice(2, 10);
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
const fresh = () => { const p = `pgtest-site-${rid()}`; created.push(p); return p; };

function contract(name: string, make: () => ProjectStore) {
  describe(name, () => {
    it("a new project has no site and no property", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      expect(await s.site(p)).toEqual({});
    });
    it("sets both fields, one field at a time, and leaves the other alone", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      expect(await s.setSite(p, { siteUrl: "https://a.example/" })).toBe(true);
      expect(await s.site(p)).toEqual({ siteUrl: "https://a.example/" });
      expect(await s.setSite(p, { gscProperty: "sc-domain:a.example" })).toBe(true);
      expect(await s.site(p)).toEqual({ siteUrl: "https://a.example/", gscProperty: "sc-domain:a.example" });
    });
    it("null clears one field and an empty patch changes nothing", async () => {
      const s = make(), p = fresh();
      await s.claim(p, "u1");
      await s.setSite(p, { siteUrl: "https://a.example/", gscProperty: "sc-domain:a.example" });
      await s.setSite(p, { gscProperty: null });
      expect(await s.site(p)).toEqual({ siteUrl: "https://a.example/" });
      expect(await s.setSite(p, {})).toBe(true);
      expect(await s.site(p)).toEqual({ siteUrl: "https://a.example/" });
    });
    it("an unknown project is refused and creates nothing", async () => {
      const s = make(), p = fresh();
      expect(await s.setSite(p, { siteUrl: "https://a.example/" })).toBe(false);
      expect(await s.site(p)).toEqual({});
      expect(await s.owner(p)).toBeUndefined();
    });
    it("keeps projects apart", async () => {
      const s = make(), a = fresh(), b = fresh();
      await s.claim(a, "u1"); await s.claim(b, "u1");
      await s.setSite(a, { siteUrl: "https://a.example/" });
      expect(await s.site(b)).toEqual({});
    });
  });
}

contract("project site (memory)", memoryProjectStore);

describe.skipIf(!pool)("postgres project site columns (needs DATABASE_URL and the migrated schema)", () => {
  contract("project site (postgres)", () => pgProjectStore(pool!));

  describe("postgres-only behaviour", () => {
    it("the schema refuses an empty or oversized site url and property", async () => {
      const p = fresh(), s = pgProjectStore(pool!);
      await s.claim(p, "u1");
      await expect(s.setSite(p, { siteUrl: "" })).rejects.toThrow(/site_url/);
      await expect(s.setSite(p, { siteUrl: "h".repeat(2001) })).rejects.toThrow(/site_url/);
      await expect(s.setSite(p, { gscProperty: "g".repeat(301) })).rejects.toThrow(/gsc_property/);
      expect(await s.site(p)).toEqual({});
    });
    it("accepts the longest allowed values", async () => {
      const p = fresh(), s = pgProjectStore(pool!);
      await s.claim(p, "u1");
      expect(await s.setSite(p, { siteUrl: "h".repeat(2000), gscProperty: "g".repeat(300) })).toBe(true);
    });
  });

  afterAll(async () => {
    await pool!.query("DELETE FROM app.projects WHERE id = ANY($1)", [created]);
    await pool!.end();
  });
});
