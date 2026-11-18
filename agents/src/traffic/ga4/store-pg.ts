import type pg from "pg";
import type { ReferralRow } from "../classify";
import { checkProjectId, type Ga4Store } from "./store";

export function pgGa4Store(pool: pg.Pool): Ga4Store {
  return {
    async replaceWindow(projectId, startDate, endDate, rows) {
      checkProjectId(projectId);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM app.ai_referral_daily WHERE project_id = $1 AND day BETWEEN $2 AND $3", [projectId, startDate, endDate]);
        for (const r of rows) {
          await client.query(
            "INSERT INTO app.ai_referral_daily (project_id, day, path, vendor, assistant, visits) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (project_id, day, path, vendor, assistant) DO UPDATE SET visits = EXCLUDED.visits",
            [projectId, r.day, r.path.slice(0, 2000), r.vendor.slice(0, 100), r.name.slice(0, 100), r.visits],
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
        "SELECT day::text AS day, path, vendor, assistant, visits FROM app.ai_referral_daily WHERE project_id = $1 AND day BETWEEN $2 AND $3 ORDER BY day, path, assistant",
        [projectId, startDate, endDate],
      );
      return res.rows.map((r): ReferralRow => ({ day: String(r.day).slice(0, 10), path: r.path, kind: "referral", vendor: r.vendor, name: r.assistant, visits: Number(r.visits) }));
    },
  };
}
