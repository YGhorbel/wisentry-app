import type pg from "pg";
import { checkProjectId } from "./gsc/store";
import { MATCH_METHOD, type QueryMatch } from "./match";
import type { MatchStore } from "./match-store";

export function pgMatchStore(pool: pg.Pool): MatchStore {
  return {
    async replace(projectId, pullId, method, rows) {
      checkProjectId(projectId);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        await client.query("DELETE FROM app.gsc_prompt_matches WHERE project_id = $1 AND pull_id = $2 AND method = $3", [projectId, pullId, method]);
        for (const r of rows) {
          await client.query(
            "INSERT INTO app.gsc_prompt_matches (project_id, pull_id, method, query, prompt_id, score, matched) VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (pull_id, method, query) DO NOTHING",
            [projectId, pullId, method, r.query.slice(0, 2000), r.promptId ?? null, r.score, r.matched],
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
    async list(projectId, pullId, method) {
      checkProjectId(projectId);
      const res = await pool.query(
        "SELECT query, prompt_id, score, matched FROM app.gsc_prompt_matches WHERE project_id = $1 AND pull_id = $2 AND method = $3 ORDER BY query COLLATE \"C\"",
        [projectId, pullId, method],
      );
      return res.rows.map((r): QueryMatch => ({ query: r.query, ...(r.prompt_id ? { promptId: r.prompt_id } : {}), score: Number(r.score), method: method as typeof MATCH_METHOD, matched: r.matched }));
    },
  };
}
