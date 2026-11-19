// Deleting or exporting a project must cover the tables added by migrations 0029 to 0034 (site columns, AI referrals, AI crawlers, AI access audit, page watches).
// Needs DATABASE_URL and the migrated schema (npm run db:migrate); without it, it is skipped.
import pg from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { deleteProjectData, exportProjectData } from "../src/privacy/delete";
import { PROJECT_TABLES } from "../src/privacy/tables";
import { pgProjectStore } from "../src/projects/store";
import { newWatchId, pgPageWatchStore } from "../src/pagewatch/store";
import { pgCrawlStore } from "../src/seo/store-pg";
import { pgGa4Store } from "../src/traffic/ga4/store-pg";
import { pgCrawlerStore } from "../src/traffic/logs/store-pg";

const url = process.env.DATABASE_URL;
const pool = url ? new pg.Pool({ connectionString: url, max: 3 }) : null;
const rid = () => Math.random().toString(36).slice(2, 10);
const U = `u-${rid()}`;
const GTM_TABLES = ["page_watches", "crawl_ai_access", "crawl_runs", "ai_crawler_daily", "ai_referral_daily", "ai_referral_pulls", "market_events"] as const;
const made: string[] = [];

async function seed(p: string) {
  made.push(p);
  const ent = `ent_${rid()}${rid()}${rid()}`.replace(/[^a-z0-9_]/g, "").slice(0, 24).padEnd(24, "x");
  await pgProjectStore(pool!).claim(p, U);
  await pgProjectStore(pool!).setSite(p, { siteUrl: "https://a.example/", gscProperty: "sc-domain:a.example" });
  await pool!.query("INSERT INTO app.vis_entities (id, project_id, kind, name, entity_key, source, domains) VALUES ($1,$2,'competitor','Rival','rival','user','{rival.example}')", [ent, p]);
  await pgPageWatchStore(pool!).add({ id: newWatchId(), projectId: p, entityId: ent, url: "https://rival.example/pricing", status: "active", now: new Date() });
  await pgGa4Store(pool!).replaceWindow(p, "2026-11-01", "2026-11-01", [{ day: "2026-11-01", path: "/a", kind: "referral", vendor: "OpenAI", name: "ChatGPT", visits: 2 }]);
  await pgGa4Store(pool!).recordPull(p, "2026-11-01", "2026-11-01", "2026-11-02T00:00:00.000Z");
  await pgCrawlerStore(pool!).replaceDays(p, ["2026-11-01"], [{ day: "2026-11-01", path: "/a", kind: "crawler", vendor: "OpenAI", name: "GPTBot", purpose: "training", claimed: 1, verified: 0 }]);
  await pgCrawlStore(pool!).save(p, {
    startUrl: "https://a.example/", origin: "https://a.example", startedAt: "2026-11-17T10:00:00.000Z", finishedAt: "2026-11-17T10:00:05.000Z", pageCap: 50, capped: false,
    robotsFound: true, sitemapUrls: 0, blockedByRobots: 0, pages: [], issues: [], counts: { error: 0, warning: 0, info: 0 },
    aiAccess: { robots: "found", llms: { state: "present", bytes: 5, hasH1: true }, bots: [{ bot: "GPTBot", vendor: "OpenAI", purpose: "training", state: "blocked", pagesBlocked: 1, pagesChecked: 1 }] },
  });
}
const n = async (table: string, p: string) => Number((await pool!.query(`SELECT count(*) AS n FROM app.${table} WHERE project_id = $1`, [p])).rows[0].n);
const counts = async (p: string) => Object.fromEntries(await Promise.all(GTM_TABLES.map(async (t) => [t, await n(t, p)] as const)));

describe.skipIf(!pool)("privacy cover for the GTM tables (needs DATABASE_URL and the migrated schema)", () => {
  const A = `pgtest-priv-a-${rid()}`, B = `pgtest-priv-b-${rid()}`;

  it("every new table is in the project table list", () => {
    for (const t of GTM_TABLES) expect(PROJECT_TABLES).toContain(t);
  });
  it("the export holds the project's rows in every new table, and none of another project", async () => {
    await seed(A); await seed(B);
    const e = await exportProjectData(pool!, A, U);
    for (const t of ["page_watches", "crawl_ai_access", "ai_crawler_daily", "ai_referral_daily", "ai_referral_pulls"]) expect(e.tables[t], t).toHaveLength(1);
    expect(JSON.stringify(e)).not.toContain(B);
  });
  it("delete leaves project A with no rows in any new table and project B unchanged", async () => {
    const beforeB = await counts(B);
    expect(beforeB).toMatchObject({ page_watches: 1, crawl_ai_access: 1, ai_crawler_daily: 1, ai_referral_daily: 1, ai_referral_pulls: 1, crawl_runs: 1 });
    expect((await counts(A)).page_watches).toBe(1);
    const r = await deleteProjectData(pool!, A);
    expect(await counts(A)).toEqual({ page_watches: 0, crawl_ai_access: 0, crawl_runs: 0, ai_crawler_daily: 0, ai_referral_daily: 0, ai_referral_pulls: 0, market_events: 0 });
    expect(await counts(B)).toEqual(beforeB);
    expect(r.counts).toMatchObject({ page_watches: 1, crawl_ai_access: 1, ai_crawler_daily: 1, ai_referral_daily: 1, ai_referral_pulls: 1, projects: 1 });
    expect((await pool!.query("SELECT 1 FROM app.projects WHERE id = $1", [A])).rowCount).toBe(0); // site_url and gsc_property go with the project row
    expect((await pool!.query("SELECT 1 FROM app.projects WHERE id = $1 AND site_url IS NOT NULL", [B])).rowCount).toBe(1);
  });

  afterAll(async () => {
    for (const p of made) await deleteProjectData(pool!, p);
    await pool!.end();
  });
});
