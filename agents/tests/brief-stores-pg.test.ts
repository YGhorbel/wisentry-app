// Contract tests for the Brief store (0001 app.briefs) and the page cache (0001 app.fetch_cache): the same cases run on memory and on Postgres.
// The Postgres half needs DATABASE_URL and the migrated schema (npm run db:migrate); without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { hashUrl, memoryPageCache, pgPageCache, type CachedPage, type PageCache } from "../src/brief/cache";
import { emptyBrief } from "../src/brief/schema";
import { createBriefService, memoryBriefStore, pgBriefStore, type BriefStore } from "../src/brief/service";

const rid = () => Math.random().toString(36).slice(2, 10);
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const projects: string[] = [];
const hashes: string[] = [];
const fresh = () => { const p = `pgtest-brief-${rid()}`; projects.push(p); return p; };
const freshHash = () => { const h = hashUrl(`https://pgtest-${rid()}.example/`); hashes.push(h); return h; };
const draft = (projectId: string) => emptyBrief({ projectId, sourceUrl: "https://example.com/", createdBy: "site" });

function briefContract(name: string, make: () => BriefStore) {
  describe(name, () => {
    it("starts at version 1 and counts per project", async () => {
      const s = createBriefService(make()), a = fresh(), b = fresh();
      expect((await s.appendVersion(draft(a))).version).toBe(1);
      expect((await s.appendVersion(draft(a))).version).toBe(2);
      expect((await s.appendVersion(draft(b))).version).toBe(1);
    });
    it("latest is the newest version, or null for an unknown project", async () => {
      const s = createBriefService(make()), p = fresh();
      expect(await s.latest(p)).toBeNull();
      await s.appendVersion(draft(p));
      await s.appendVersion(draft(p));
      expect((await s.latest(p))?.version).toBe(2);
    });
    it("old versions stay unchanged and round-trip whole", async () => {
      const s = createBriefService(make()), p = fresh();
      const v1 = await s.appendVersion(draft(p));
      await s.appendVersion(draft(p));
      expect(await s.get(p, 1)).toEqual(v1);
      expect(await s.get(p, 3)).toBeNull();
    });
    it("one project never reads another's versions", async () => {
      const s = createBriefService(make()), a = fresh(), b = fresh();
      await s.appendVersion(draft(a));
      expect(await s.get(b, 1)).toBeNull();
    });
  });
}

const page = (over: Partial<CachedPage> = {}): CachedPage => ({ finalUrl: "https://a.example/", title: "A", lang: "en", text: "hello world", textHash: "th1", truncated: false, jsShell: false, fetchedAt: new Date().toISOString(), ...over });

function cacheContract(name: string, make: () => PageCache) {
  describe(name, () => {
    it("returns what was stored, flags included, before it expires", async () => {
      const c = make(), h = freshHash();
      const p = page({ truncated: true, jsShell: true, rendered: true, renderTried: true });
      await c.put(h, p, 60_000);
      expect(await c.get(h, new Date())).toEqual(p);
    });
    it("misses an unknown url and an expired entry", async () => {
      const c = make(), h = freshHash();
      expect(await c.get(h, new Date())).toBeNull();
      await c.put(h, page(), 1_000);
      expect(await c.get(h, new Date(Date.now() + 5_000))).toBeNull();
    });
    it("a second put for the same url replaces the first", async () => {
      const c = make(), h = freshHash();
      await c.put(h, page({ text: "old", textHash: "t-old" }), 60_000);
      await c.put(h, page({ text: "new", textHash: "t-new", lang: undefined }), 60_000);
      const got = await c.get(h, new Date());
      expect(got?.text).toBe("new");
      expect(got?.textHash).toBe("t-new");
      expect(got?.lang).toBeUndefined();
    });
  });
}

briefContract("brief store (memory)", memoryBriefStore);
cacheContract("page cache (memory)", memoryPageCache);

describe.skipIf(!pool)("postgres brief store and page cache (needs DATABASE_URL and the migrated schema)", () => {
  afterAll(async () => {
    // Throwaway ids only: rows made by this file, never anything else.
    await pool!.query("DELETE FROM app.briefs WHERE project_id = ANY($1)", [projects]);
    await pool!.query("DELETE FROM app.fetch_cache WHERE url_hash = ANY($1)", [hashes]);
    await pool!.end();
  });
  briefContract("brief store (postgres)", () => pgBriefStore(pool!));
  cacheContract("page cache (postgres)", () => pgPageCache(pool!));

  describe("postgres-only behaviour", () => {
    it("a second insert of the same version fails loudly and keeps the first", async () => {
      const store = pgBriefStore(pool!), p = fresh();
      await store.insert({ ...draft(p), version: 1 });
      await expect(store.insert({ ...draft(p), version: 1, createdBy: "user" })).rejects.toThrow(/unique|duplicate/i);
      expect((await store.get(p, 1))?.createdBy).toBe("site");
    });
    it("the schema refuses version 0 and an unknown author", async () => {
      const store = pgBriefStore(pool!), p = fresh();
      await expect(store.insert({ ...draft(p), version: 0 })).rejects.toThrow(/version/);
      await expect(store.insert({ ...draft(p), version: 1, createdBy: "bot" as never })).rejects.toThrow(/created_by/);
    });
    it("a put drops expired rows of other urls", async () => {
      const c = pgPageCache(pool!), old = freshHash(), h = freshHash();
      await pool!.query("INSERT INTO app.fetch_cache (url_hash, expires_at, outcome) VALUES ($1, now() - interval '1 hour', '{}')", [old]);
      await c.put(h, page(), 60_000);
      const r = await pool!.query("SELECT 1 FROM app.fetch_cache WHERE url_hash = $1", [old]);
      expect(r.rowCount).toBe(0);
    });
  });
});
