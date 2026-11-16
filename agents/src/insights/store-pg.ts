import type pg from "pg";
import { z } from "zod";
import { GapSchema, InsightMode, InsightSchema, ThemeSchema, newInsightRunId, type InsightRunRecord, type Insight, type Theme } from "./schema";
import { cleanGaps, checkOwn, type InsightStore } from "./store";

const RunRow = z.object({
  mode: InsightMode, status: z.enum(["running", "suspended", "done", "cancelled", "failed"]),
  counts: z.record(z.string(), z.number()), gaps: z.array(GapSchema),
});
const toRun = (x: any): InsightRunRecord => ({
  ...RunRow.parse({ mode: x.mode, status: x.status, counts: x.counts ?? {}, gaps: x.gaps ?? [] }),
  id: x.id, projectId: x.project_id, stopReason: x.stop_reason ?? undefined, quote: x.quote,
  calls: x.calls, inputTokens: x.input_tokens, outputTokens: x.output_tokens,
  costUsd: x.cost_usd === null ? null : Number(x.cost_usd),
  startedAt: x.started_at, finishedAt: x.finished_at ?? undefined,
});

export function pgInsightStore(pool: pg.Pool): InsightStore {
  async function replace(table: "insight_themes" | "insights", projectId: string, runId: string, rows: Array<{ id: string; cols: unknown[] }>, colNames: string[]) {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      if (table === "insight_themes") await c.query("UPDATE app.insights SET theme_id = NULL WHERE project_id = $1 AND run_id = $2", [projectId, runId]);
      await c.query(`DELETE FROM app.${table} WHERE project_id = $1 AND run_id = $2`, [projectId, runId]);
      for (const r of rows) {
        const ph = colNames.map((_, i) => `$${i + 4}`).join(",");
        await c.query(`INSERT INTO app.${table} (id, project_id, run_id, ${colNames.join(",")}) VALUES ($1,$2,$3,${ph})`, [r.id, projectId, runId, ...r.cols]);
      }
      await c.query("COMMIT");
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
  return {
    async startRun(r) {
      const id = newInsightRunId();
      await pool.query(
        "INSERT INTO app.insight_runs (id, project_id, mode, status, quote, started_at) VALUES ($1,$2,$3,$4,$5,$6)",
        [id, r.projectId, r.mode, r.status ?? "running", JSON.stringify(r.quote ?? null), r.now],
      );
      return id;
    },
    async saveThemes(projectId, runId, ts) {
      const parsed = ts.map((t) => ThemeSchema.parse(t));
      checkOwn(projectId, parsed);
      await replace("insight_themes", projectId, runId, parsed.map((t) => ({ id: t.id, cols: [t.label ?? null, JSON.stringify(t.evidenceIds), t.size] })), ["label", "evidence_ids", "size"]);
    },
    async saveInsights(projectId, runId, ins) {
      const parsed = ins.map((i) => InsightSchema.parse(i));
      checkOwn(projectId, parsed);
      await replace("insights", projectId, runId, parsed.map((i) => ({ id: i.id, cols: [i.type, i.claimId, i.themeId ?? null, i.confidence] })), ["type", "claim_id", "theme_id", "confidence"]);
    },
    async finishRun(projectId, runId, f) {
      const r = await pool.query(
        `UPDATE app.insight_runs SET status = $3, stop_reason = $4, counts = $5, calls = $6, input_tokens = $7, output_tokens = $8,
           cost_usd = $9, gaps = $10, finished_at = $11 WHERE project_id = $1 AND id = $2 AND status IN ('running','suspended')`,
        [projectId, runId, f.status, f.stopReason ?? null, JSON.stringify(f.counts), f.calls, f.inputTokens, f.outputTokens, f.costUsd, JSON.stringify(cleanGaps(f.gaps)), f.now],
      );
      if (!r.rowCount) throw new Error("run not found in this project or already finished");
    },
    async setRunStatus(projectId, runId, status) {
      const r = await pool.query("UPDATE app.insight_runs SET status = $3 WHERE project_id = $1 AND id = $2 AND status = 'suspended'", [projectId, runId, status]);
      if (!r.rowCount) throw new Error("run not found in this project or not suspended");
    },
    async failStale(cutoff, now) {
      return (await pool.query("UPDATE app.insight_runs SET status = 'failed', stop_reason = 'restarted', finished_at = $2 WHERE status = 'running' AND started_at < $1", [cutoff, now])).rowCount ?? 0;
    },
    async getRun(projectId, runId) {
      const r = await pool.query("SELECT * FROM app.insight_runs WHERE project_id = $1 AND id = $2", [projectId, runId]);
      return r.rows[0] ? toRun(r.rows[0]) : undefined;
    },
    async getThemes(projectId, runId): Promise<Theme[]> {
      const r = await pool.query("SELECT * FROM app.insight_themes WHERE project_id = $1 AND run_id = $2 ORDER BY id", [projectId, runId]);
      return r.rows.map((x) => ThemeSchema.parse({ id: x.id, projectId: x.project_id, runId: x.run_id, label: x.label ?? undefined, evidenceIds: x.evidence_ids, size: x.size }));
    },
    async getInsights(projectId, runId): Promise<Insight[]> {
      const r = await pool.query("SELECT * FROM app.insights WHERE project_id = $1 AND run_id = $2 ORDER BY id", [projectId, runId]);
      return r.rows.map((x) => InsightSchema.parse({ id: x.id, projectId: x.project_id, runId: x.run_id, type: x.type, claimId: x.claim_id, themeId: x.theme_id ?? undefined, confidence: x.confidence }));
    },
  };
}
