import type pg from "pg";
import type { SearchRow, SitemapInfo, UrlInspection } from "./client";
import { checkProjectId, newGscPullId, type GscStore, type StoredGscPull } from "./store";

const day = (d: Date | string) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);
const text = (v: string | undefined, max: number) => (v === undefined ? null : v.slice(0, max));

export function pgGscStore(pool: pg.Pool): GscStore {
  return {
    async save(projectId, p) {
      checkProjectId(projectId);
      const id = newGscPullId();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("INSERT INTO app.gsc_pulls (id, project_id, site_url, start_date, end_date, pulled_at) VALUES ($1,$2,$3,$4,$5,$6)", [id, projectId, p.siteUrl, p.startDate, p.endDate, p.pulledAt]);
        for (const [dimension, rows] of [["query", p.queries], ["page", p.pages]] as const) {
          for (const r of rows) {
            await client.query(
              "INSERT INTO app.gsc_rows (project_id, pull_id, dimension, key, clicks, impressions, ctr, position) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (pull_id, dimension, key) DO NOTHING",
              [projectId, id, dimension, r.key.slice(0, 2000), r.clicks, r.impressions, r.ctr, r.position],
            );
          }
        }
        for (const s of p.sitemaps) {
          await client.query(
            "INSERT INTO app.gsc_sitemaps (project_id, pull_id, path, last_submitted, last_downloaded, is_pending, warnings, errors, submitted, indexed) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (pull_id, path) DO NOTHING",
            [projectId, id, s.path.slice(0, 2000), s.lastSubmitted ?? null, s.lastDownloaded ?? null, s.isPending, s.warnings, s.errors, s.submitted, s.indexed],
          );
        }
        for (const u of p.inspections) {
          await client.query(
            "INSERT INTO app.gsc_inspections (project_id, pull_id, url, verdict, coverage_state, robots_txt_state, indexing_state, page_fetch_state, last_crawl_time, google_canonical, user_canonical) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT (pull_id, url) DO NOTHING",
            [projectId, id, u.url.slice(0, 2000), u.verdict.slice(0, 40), text(u.coverageState, 500), text(u.robotsTxtState, 100), text(u.indexingState, 100), text(u.pageFetchState, 100), text(u.lastCrawlTime, 100), text(u.googleCanonical, 2000), text(u.userCanonical, 2000)],
          );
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
    async latest(projectId, days) {
      checkProjectId(projectId);
      const head = await pool.query(
        "SELECT id, site_url, start_date::text AS start_date, end_date::text AS end_date, pulled_at FROM app.gsc_pulls WHERE project_id = $1 AND ($2::int IS NULL OR (end_date - start_date + 1) = $2::int) ORDER BY pulled_at DESC LIMIT 1",
        [projectId, days ?? null],
      );
      const h = head.rows[0];
      if (!h) return undefined;
      const [rows, maps, insp] = await Promise.all([
        pool.query("SELECT dimension, key, clicks, impressions, ctr, position FROM app.gsc_rows WHERE project_id = $1 AND pull_id = $2 ORDER BY clicks DESC, impressions DESC", [projectId, h.id]),
        pool.query("SELECT * FROM app.gsc_sitemaps WHERE project_id = $1 AND pull_id = $2 ORDER BY path", [projectId, h.id]),
        pool.query("SELECT * FROM app.gsc_inspections WHERE project_id = $1 AND pull_id = $2 ORDER BY url", [projectId, h.id]),
      ]);
      const row = (r: Record<string, unknown>): SearchRow => ({ key: String(r.key), clicks: Number(r.clicks), impressions: Number(r.impressions), ctr: Number(r.ctr), position: Number(r.position) });
      const sitemaps: SitemapInfo[] = maps.rows.map((m) => ({
        path: m.path, ...(m.last_submitted ? { lastSubmitted: m.last_submitted } : {}), ...(m.last_downloaded ? { lastDownloaded: m.last_downloaded } : {}),
        isPending: m.is_pending, warnings: m.warnings, errors: m.errors, submitted: m.submitted, indexed: m.indexed,
      }));
      const inspections: UrlInspection[] = insp.rows.map((u) => {
        const o: UrlInspection = { url: u.url, verdict: u.verdict };
        if (u.coverage_state) o.coverageState = u.coverage_state;
        if (u.robots_txt_state) o.robotsTxtState = u.robots_txt_state;
        if (u.indexing_state) o.indexingState = u.indexing_state;
        if (u.page_fetch_state) o.pageFetchState = u.page_fetch_state;
        if (u.last_crawl_time) o.lastCrawlTime = u.last_crawl_time;
        if (u.google_canonical) o.googleCanonical = u.google_canonical;
        if (u.user_canonical) o.userCanonical = u.user_canonical;
        return o;
      });
      const stored: StoredGscPull = {
        id: h.id, projectId,
        pull: {
          siteUrl: h.site_url, startDate: day(h.start_date), endDate: day(h.end_date), pulledAt: new Date(h.pulled_at).toISOString(),
          queries: rows.rows.filter((r) => r.dimension === "query").map(row), pages: rows.rows.filter((r) => r.dimension === "page").map(row), sitemaps, inspections,
        },
      };
      return stored;
    },
  };
}
