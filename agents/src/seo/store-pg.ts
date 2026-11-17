import type pg from "pg";
import { checkProjectId, newCrawlRunId, type CrawlStore, type StoredCrawl } from "./store";
import type { CrawledPage, CrawlIssue, SiteCrawl } from "./types";

const iso = (d: Date | string) => new Date(d).toISOString();

export function pgCrawlStore(pool: pg.Pool): CrawlStore {
  return {
    async save(projectId, c) {
      checkProjectId(projectId);
      const id = newCrawlRunId();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query(
          `INSERT INTO app.crawl_runs (id, project_id, start_url, origin, page_cap, capped, robots_found, sitemap_urls, blocked_by_robots, errors, warnings, infos, started_at, finished_at)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
          [id, projectId, c.startUrl, c.origin, c.pageCap, c.capped, c.robotsFound, c.sitemapUrls, c.blockedByRobots, c.counts.error, c.counts.warning, c.counts.info, c.startedAt, c.finishedAt],
        );
        for (const p of c.pages) {
          await client.query(
            `INSERT INTO app.crawl_pages (project_id, run_id, url, status, failure, final_url, redirect_chain, title, description, canonical, h1_count, noindex, in_sitemap, link_count)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT (run_id, url) DO NOTHING`,
            [projectId, id, p.url, p.status, p.failure ?? null, p.finalUrl ?? null, p.redirectChain, p.title.slice(0, 1000), p.description.slice(0, 2000), p.canonical?.slice(0, 2000) ?? null, p.h1Count, p.noindex, p.inSitemap, p.linkCount],
          );
        }
        let seq = 0;
        for (const i of c.issues) {
          await client.query("INSERT INTO app.crawl_issues (project_id, run_id, seq, kind, severity, page_url, detail) VALUES ($1,$2,$3,$4,$5,$6,$7)", [projectId, id, seq++, i.kind, i.severity, i.pageUrl, i.detail?.slice(0, 2000) ?? null]);
        }
        await client.query("COMMIT");
        return id;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    async latest(projectId) {
      const r = await pool.query("SELECT * FROM app.crawl_runs WHERE project_id = $1 ORDER BY finished_at DESC, id DESC LIMIT 1", [projectId]);
      const run = r.rows[0];
      if (!run) return undefined;
      const [pages, issues] = await Promise.all([
        pool.query("SELECT * FROM app.crawl_pages WHERE project_id = $1 AND run_id = $2 ORDER BY url", [projectId, run.id]),
        pool.query("SELECT * FROM app.crawl_issues WHERE project_id = $1 AND run_id = $2 ORDER BY seq", [projectId, run.id]),
      ]);
      const crawl: SiteCrawl = {
        startUrl: run.start_url, origin: run.origin, startedAt: iso(run.started_at), finishedAt: iso(run.finished_at), pageCap: run.page_cap, capped: run.capped,
        robotsFound: run.robots_found, sitemapUrls: run.sitemap_urls, blockedByRobots: run.blocked_by_robots,
        pages: pages.rows.map((x): CrawledPage => ({
          url: x.url, status: x.status, ...(x.failure ? { failure: x.failure } : {}), ...(x.final_url ? { finalUrl: x.final_url } : {}), redirectChain: x.redirect_chain,
          title: x.title, description: x.description, ...(x.canonical ? { canonical: x.canonical } : {}), h1Count: x.h1_count, noindex: x.noindex, inSitemap: x.in_sitemap, linkCount: x.link_count,
        })),
        issues: issues.rows.map((x): CrawlIssue => ({ kind: x.kind, severity: x.severity, pageUrl: x.page_url, ...(x.detail ? { detail: x.detail } : {}) })),
        counts: { error: run.errors, warning: run.warnings, info: run.infos },
      };
      const stored: StoredCrawl = { id: run.id, projectId, crawl };
      return stored;
    },
    async list(projectId, limit = 20) {
      const r = await pool.query(
        "SELECT id, origin, finished_at, errors, warnings, infos, (SELECT count(*)::int FROM app.crawl_pages p WHERE p.run_id = r.id) AS pages FROM app.crawl_runs r WHERE project_id = $1 ORDER BY finished_at DESC, id DESC LIMIT $2",
        [projectId, Math.min(Math.max(limit, 1), 100)],
      );
      return r.rows.map((x) => ({ id: x.id, projectId, origin: x.origin, finishedAt: iso(x.finished_at), pages: x.pages, counts: { error: x.errors, warning: x.warnings, info: x.infos } }));
    },
  };
}
