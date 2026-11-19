import type pg from "pg";
import type { CrawlerRow } from "../classify";
import type { CrawlerPurpose } from "../sources";
import { checkProjectId, type CrawlerStore } from "./store";

export function pgCrawlerStore(pool: pg.Pool): CrawlerStore {
  return {
    async replaceDays(projectId, days, rows) {
      checkProjectId(projectId);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM app.ai_crawler_daily WHERE project_id = $1 AND day = ANY($2::date[])", [projectId, [...days]]);
        for (const r of rows) {
          await client.query(
            "INSERT INTO app.ai_crawler_daily (project_id, day, path, vendor, bot, purpose, claimed, verified) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (project_id, day, path, vendor, bot) DO UPDATE SET claimed = EXCLUDED.claimed, verified = EXCLUDED.verified, purpose = EXCLUDED.purpose",
            [projectId, r.day, r.path.slice(0, 2000), r.vendor.slice(0, 100), r.name.slice(0, 100), r.purpose, r.claimed, r.verified],
          );
        }
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw e;
      } finally {
        client.release();
      }
    },
    async list(projectId, startDate, endDate) {
      checkProjectId(projectId);
      const res = await pool.query(
        "SELECT day::text AS day, path, vendor, bot, purpose, claimed, verified FROM app.ai_crawler_daily WHERE project_id = $1 AND day BETWEEN $2 AND $3 ORDER BY day, path, bot",
        [projectId, startDate, endDate],
      );
      return res.rows.map((r): CrawlerRow => ({
        day: String(r.day).slice(0, 10), path: r.path, kind: "crawler", vendor: r.vendor, name: r.bot,
        purpose: r.purpose as CrawlerPurpose, claimed: Number(r.claimed), verified: Number(r.verified),
      }));
    },
  };
}
