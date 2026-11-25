// Contract tests for the crawl, Search Console and Bing stores: the same cases run on the memory store and on Postgres.
// The Postgres half needs DATABASE_URL and the migrated schema (npm run db:migrate); without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { CRAWL_RUN_ID_RE, memCrawlStore, type CrawlStore } from "../src/seo/store";
import { pgCrawlStore } from "../src/seo/store-pg";
import type { SiteCrawl } from "../src/seo/types";
import { memGscStore, type GscPull, type GscStore } from "../src/seo/gsc/store";
import { pgGscStore } from "../src/seo/gsc/store-pg";
import { memBingStore, type BingPull, type BingStore } from "../src/seo/bing/store";
import { pgBingStore } from "../src/seo/bing/store-pg";

const rid = () => Math.random().toString(36).slice(2, 10);
const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const created: string[] = [];
const fresh = () => { const p = `pgtest-${rid()}`; created.push(p); return p; };

const crawl = (o: Partial<SiteCrawl> = {}): SiteCrawl => ({
  startUrl: "https://a.test/", origin: "https://a.test", startedAt: "2026-11-17T10:00:00.000Z", finishedAt: "2026-11-17T10:00:05.000Z", pageCap: 50, capped: false,
  robotsFound: true, sitemapUrls: 2, blockedByRobots: 1,
  pages: [
    { url: "https://a.test/", status: 200, redirectChain: [], title: "Home", description: "D", h1Count: 1, noindex: false, inSitemap: true, linkCount: 3 },
    { url: "https://a.test/old", status: 200, failure: "timeout", finalUrl: "https://a.test/new", redirectChain: ["https://a.test/old"], title: "", description: "", canonical: "https://a.test/new", h1Count: 0, noindex: true, inSitemap: false, linkCount: 0 },
  ],
  issues: [
    { kind: "broken_link", severity: "error", pageUrl: "https://a.test/", detail: "https://a.test/x" },
    { kind: "title_missing", severity: "warning", pageUrl: "https://a.test/old" },
  ],
  counts: { error: 1, warning: 1, info: 0 }, ...o,
});

const row = (key: string, clicks: number) => ({ key, clicks, impressions: clicks * 10, ctr: 0.1, position: 4.5 });
const gscPull = (o: Partial<GscPull> = {}): GscPull => ({
  siteUrl: "sc-domain:a.test", startDate: "2026-10-21", endDate: "2026-11-17", pulledAt: "2026-11-17T12:00:00.000Z",
  queries: [row("best tool", 9), row("tool", 2)], pages: [row("https://a.test/", 7)],
  sitemaps: [
    { path: "https://a.test/a.xml", lastSubmitted: "2026-11-01T00:00:00Z", lastDownloaded: "2026-11-02T00:00:00Z", isPending: false, warnings: 1, errors: 0, submitted: 10, indexed: 8 },
    { path: "https://a.test/b.xml", isPending: true, warnings: 0, errors: 0, submitted: 0, indexed: 0 },
  ],
  inspections: [
    { url: "https://a.test/", verdict: "PASS", coverageState: "Indexed", robotsTxtState: "ALLOWED", indexingState: "INDEXING_ALLOWED", pageFetchState: "SUCCESSFUL", lastCrawlTime: "2026-11-10T00:00:00Z", googleCanonical: "https://a.test/", userCanonical: "https://a.test/" },
    { url: "https://a.test/b", verdict: "NEUTRAL" },
  ], ...o,
});
const bingPull = (o: Partial<BingPull> = {}): BingPull => ({
  siteUrl: "https://a.test/", startDate: "2026-10-21", endDate: "2026-11-17", pulledAt: "2026-11-17T12:00:00.000Z",
  queries: [row("best tool", 9), row("tool", 2)], pages: [row("https://a.test/", 7)],
  sitemaps: [{ url: "https://a.test/a.xml", type: "Sitemap", status: "Success", lastCrawled: "2026-11-10", urlCount: 12 }, { url: "https://a.test/b.xml", urlCount: 0 }],
  ...o,
});

function crawlContract(name: string, make: () => CrawlStore) {
  describe(name, () => {
    it("round-trips a crawl, optional fields included", async () => {
      const s = make(), p = fresh();
      const id = await s.save(p, crawl());
      expect(await s.latest(p)).toEqual({ id, projectId: p, crawl: crawl() });
    });
    it("save returns a run id in the crawl_ format the routes accept", async () => {
      const s = make(), p = fresh();
      expect(await s.save(p, crawl())).toMatch(CRAWL_RUN_ID_RE);
    });
    it("list rows carry counts only, never the crawl itself", async () => {
      const s = make(), p = fresh();
      await s.save(p, crawl());
      const [run] = await s.list(p);
      expect(run).toBeDefined();
      expect(run).not.toHaveProperty("crawl");
    });
    it("round-trips the AI access audit, and a crawl without one comes back without one", async () => {
      const s = make(), p = fresh();
      const aiAccess = { robots: "found" as const, llms: { state: "present" as const, bytes: 12, hasH1: true }, bots: [{ bot: "GPTBot", vendor: "OpenAI", purpose: "training" as const, state: "partial" as const, pagesBlocked: 1, pagesChecked: 3 }] };
      await s.save(p, crawl({ aiAccess }));
      expect((await s.latest(p))!.crawl.aiAccess).toEqual(aiAccess);
      const q = fresh();
      await s.save(q, crawl());
      expect((await s.latest(q))!.crawl.aiAccess).toBeUndefined();
    });
    it("latest is the newest finished run; list is newest first with each run's page and issue counts", async () => {
      const s = make(), p = fresh();
      await s.save(p, crawl({ finishedAt: "2026-11-17T10:00:05.000Z", counts: { error: 3, warning: 1, info: 0 } }));
      const newest = await s.save(p, crawl({ finishedAt: "2026-11-19T10:00:00.000Z", pages: [], issues: [], counts: { error: 0, warning: 0, info: 0 } }));
      await s.save(p, crawl({ finishedAt: "2026-11-18T10:00:00.000Z" }));
      expect((await s.latest(p))?.id).toBe(newest);
      const runs = await s.list(p);
      expect(runs.map((r) => r.finishedAt)).toEqual(["2026-11-19T10:00:00.000Z", "2026-11-18T10:00:00.000Z", "2026-11-17T10:00:05.000Z"]);
      expect(runs.map((r) => r.pages)).toEqual([0, 2, 2]);
      expect(runs.map((r) => r.counts.error)).toEqual([0, 1, 3]);
      expect(runs[1]).toMatchObject({ projectId: p, origin: "https://a.test", counts: { error: 1, warning: 1, info: 0 } });
      expect(await s.list(p, 2)).toHaveLength(2);
    });
    it("keeps projects apart and returns nothing for an unknown project", async () => {
      const s = make(), a = fresh(), b = fresh();
      await s.save(a, crawl());
      expect(await s.latest(b)).toBeUndefined();
      expect(await s.list(b)).toEqual([]);
    });
    it("rejects an empty or oversized project id", async () => {
      const s = make();
      await expect(s.save("", crawl())).rejects.toThrow("invalid project id");
      await expect(s.save("x".repeat(201), crawl())).rejects.toThrow("invalid project id");
    });
  });
}

function gscContract(name: string, make: () => GscStore) {
  describe(name, () => {
    it("round-trips a pull with queries, pages, sitemaps and inspections", async () => {
      const s = make(), p = fresh();
      const id = await s.save(p, gscPull());
      expect(await s.latest(p)).toEqual({ id, projectId: p, pull: gscPull() });
    });
    it("latest() without days is the newest pull by pulledAt", async () => {
      const s = make(), p = fresh();
      await s.save(p, gscPull({ pulledAt: "2026-11-17T12:00:00.000Z" }));
      const newest = await s.save(p, gscPull({ pulledAt: "2026-11-18T12:00:00.000Z", startDate: "2026-11-11" }));
      await s.save(p, gscPull({ pulledAt: "2026-11-16T12:00:00.000Z" }));
      expect((await s.latest(p))?.id).toBe(newest);
    });
    it("latest(days) picks the newest pull whose window is exactly that many days", async () => {
      const s = make(), p = fresh();
      const d28 = await s.save(p, gscPull({ pulledAt: "2026-11-16T12:00:00.000Z" })); // 2026-10-21..2026-11-17 is 28 days
      await s.save(p, gscPull({ startDate: "2026-11-01", endDate: "2026-11-07", pulledAt: "2026-11-14T12:00:00.000Z" }));
      const d7new = await s.save(p, gscPull({ startDate: "2026-11-11", endDate: "2026-11-17", pulledAt: "2026-11-17T12:00:00.000Z" }));
      expect((await s.latest(p, 28))?.id).toBe(d28);
      expect((await s.latest(p, 7))?.id).toBe(d7new);
      expect((await s.latest(p))?.id).toBe(d7new);
    });
    it("latest(days) is undefined when no pull has that window, and a one-day window counts as 1", async () => {
      const s = make(), p = fresh();
      await s.save(p, gscPull());
      expect(await s.latest(p, 90)).toBeUndefined();
      const one = await s.save(p, gscPull({ startDate: "2026-11-17", endDate: "2026-11-17" }));
      expect((await s.latest(p, 1))?.id).toBe(one);
    });
    it("keeps projects apart", async () => {
      const s = make(), a = fresh(), b = fresh();
      await s.save(a, gscPull());
      expect(await s.latest(b)).toBeUndefined();
      expect(await s.latest(b, 28)).toBeUndefined();
    });
    it("rejects an empty project id", async () => {
      await expect(make().save("", gscPull())).rejects.toThrow("invalid project id");
    });
  });
}

function bingContract(name: string, make: () => BingStore) {
  describe(name, () => {
    it("round-trips a pull with queries, pages and sitemaps", async () => {
      const s = make(), p = fresh();
      const id = await s.save(p, bingPull());
      expect(await s.latest(p)).toEqual({ id, projectId: p, pull: bingPull() });
    });
    it("round-trips link counts and leaves the field out when there are none", async () => {
      const s = make(), p = fresh(), q = fresh();
      const links = [{ url: "https://a.test/", count: 14 }, { url: "https://a.test/x", count: 2 }];
      await s.save(p, bingPull({ linkCounts: links }));
      expect((await s.latest(p))?.pull.linkCounts).toEqual(links);
      await s.save(q, bingPull());
      expect((await s.latest(q))?.pull).not.toHaveProperty("linkCounts");
    });
    it("latest is the newest pull by pulledAt and projects stay apart", async () => {
      const s = make(), a = fresh(), b = fresh();
      await s.save(a, bingPull({ pulledAt: "2026-11-17T12:00:00.000Z" }));
      const newest = await s.save(a, bingPull({ pulledAt: "2026-11-18T12:00:00.000Z" }));
      expect((await s.latest(a))?.id).toBe(newest);
      expect(await s.latest(b)).toBeUndefined();
    });
  });
}

crawlContract("crawl store (memory)", memCrawlStore);
gscContract("gsc store (memory)", memGscStore);
bingContract("bing store (memory)", memBingStore);

describe.skipIf(!pool)("postgres seo stores (needs DATABASE_URL and the migrated schema)", () => {
  crawlContract("crawl store (postgres)", () => pgCrawlStore(pool!));
  gscContract("gsc store (postgres)", () => pgGscStore(pool!));
  bingContract("bing store (postgres)", () => pgBingStore(pool!));

  describe("postgres-only behaviour", () => {
    it("crawl: a failed save rolls back the whole run", async () => {
      const p = fresh();
      const bad = crawl({ issues: [{ kind: "broken_link", severity: "bogus" as never, pageUrl: "https://a.test/" }] });
      await expect(pgCrawlStore(pool!).save(p, bad)).rejects.toThrow();
      expect((await pool!.query("SELECT 1 FROM app.crawl_runs WHERE project_id = $1", [p])).rowCount).toBe(0);
      expect((await pool!.query("SELECT 1 FROM app.crawl_pages WHERE project_id = $1", [p])).rowCount).toBe(0);
    });
    it("crawl: duplicate page urls collapse and long titles are cut", async () => {
      const p = fresh(), s = pgCrawlStore(pool!);
      const page = crawl().pages[0]!;
      await s.save(p, crawl({ pages: [{ ...page, title: "t".repeat(1500) }, page] }));
      const got = await s.latest(p);
      expect(got?.crawl.pages).toHaveLength(1);
      expect(got?.crawl.pages[0]?.title).toHaveLength(1000);
    });
    it("gsc: duplicate keys in one pull collapse to the first row", async () => {
      const p = fresh(), s = pgGscStore(pool!);
      await s.save(p, gscPull({ queries: [row("dup", 5), row("dup", 1)] }));
      expect((await s.latest(p))?.pull.queries).toEqual([row("dup", 5)]);
    });
    it("gsc: deleting a pull cascades to its rows, sitemaps and inspections", async () => {
      const p = fresh(), s = pgGscStore(pool!);
      await s.save(p, gscPull());
      await pool!.query("DELETE FROM app.gsc_pulls WHERE project_id = $1", [p]);
      for (const t of ["gsc_rows", "gsc_sitemaps", "gsc_inspections"]) expect((await pool!.query(`SELECT 1 FROM app.${t} WHERE project_id = $1`, [p])).rowCount).toBe(0);
    });
  });

  afterAll(async () => {
    await pool!.query("DELETE FROM app.crawl_runs WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.gsc_pulls WHERE project_id = ANY($1)", [created]);
    await pool!.query("DELETE FROM app.bing_pulls WHERE project_id = ANY($1)", [created]);
    await pool!.end();
  });
});
