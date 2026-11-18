import type pg from "pg";
import type { BingRow, BingSitemap } from "./client";
import { checkProjectId, newBingPullId, type BingStore } from "./store";

const day = (d: Date | string) => (d instanceof Date ? d.toISOString() : String(d)).slice(0, 10);
const text = (v: string | undefined, max: number) => (v === undefined ? null : v.slice(0, max));

export function pgBingStore(pool: pg.Pool): BingStore {
  return {
    async save(projectId, p) {
      checkProjectId(projectId);
      const id = newBingPullId();
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("INSERT INTO app.bing_pulls (id, project_id, site_url, start_date, end_date, pulled_at) VALUES ($1,$2,$3,$4,$5,$6)", [id, projectId, p.siteUrl, p.startDate, p.endDate, p.pulledAt]);
        for (const [dimension, rows] of [["query", p.queries], ["page", p.pages]] as const) {
          for (const r of rows) {
            await client.query(
              "INSERT INTO app.bing_rows (project_id, pull_id, dimension, key, clicks, impressions, ctr, position) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (pull_id, dimension, key) DO NOTHING",
              [projectId, id, dimension, r.key.slice(0, 2000), r.clicks, r.impressions, r.ctr, r.position],
            );
          }
        }
        for (const s of p.sitemaps) {
          await client.query(
            "INSERT INTO app.bing_sitemaps (project_id, pull_id, url, type, status, last_crawled, url_count) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (pull_id, url) DO NOTHING",
            [projectId, id, s.url.slice(0, 2000), text(s.type, 100), text(s.status, 100), text(s.lastCrawled, 100), s.urlCount],
          );
        }
        for (const l of p.linkCounts ?? []) {
          await client.query("INSERT INTO app.bing_links (project_id, pull_id, url, link_count) VALUES ($1,$2,$3,$4) ON CONFLICT (pull_id, url) DO NOTHING", [projectId, id, l.url.slice(0, 2000), l.count]);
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
      checkProjectId(projectId);
      const head = await pool.query("SELECT id, site_url, start_date::text AS start_date, end_date::text AS end_date, pulled_at FROM app.bing_pulls WHERE project_id = $1 ORDER BY pulled_at DESC LIMIT 1", [projectId]);
      const h = head.rows[0];
      if (!h) return undefined;
      const [rows, maps, links] = await Promise.all([
        pool.query("SELECT dimension, key, clicks, impressions, ctr, position FROM app.bing_rows WHERE project_id = $1 AND pull_id = $2 ORDER BY clicks DESC, impressions DESC", [projectId, h.id]),
        pool.query("SELECT * FROM app.bing_sitemaps WHERE project_id = $1 AND pull_id = $2 ORDER BY url", [projectId, h.id]),
        pool.query("SELECT url, link_count FROM app.bing_links WHERE project_id = $1 AND pull_id = $2 ORDER BY link_count DESC, url", [projectId, h.id]),
      ]);
      const row = (r: Record<string, unknown>): BingRow => ({ key: String(r.key), clicks: Number(r.clicks), impressions: Number(r.impressions), ctr: Number(r.ctr), position: Number(r.position) });
      const sitemaps: BingSitemap[] = maps.rows.map((m) => ({
        url: m.url, ...(m.type ? { type: m.type } : {}), ...(m.status ? { status: m.status } : {}), ...(m.last_crawled ? { lastCrawled: m.last_crawled } : {}), urlCount: Number(m.url_count),
      }));
      return {
        id: h.id, projectId,
        pull: {
          siteUrl: h.site_url, startDate: day(h.start_date), endDate: day(h.end_date), pulledAt: new Date(h.pulled_at).toISOString(),
          queries: rows.rows.filter((r) => r.dimension === "query").map(row), pages: rows.rows.filter((r) => r.dimension === "page").map(row), sitemaps,
          ...(links.rows.length ? { linkCounts: links.rows.map((l) => ({ url: String(l.url), count: Number(l.link_count) })) } : {}),
        },
      };
    },
  };
}
