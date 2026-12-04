import type pg from "pg";
import { AbandonStale, DEFAULT_LIST_LIMIT, ListOptions, ProjectId, PruneSteps, RunFinish, RunStart, StepRow, type RunRecord, type RunStepsPruneStore, type RunStore, type RunSweepStore } from "./store";

const num = (v: unknown) => (v === null || v === undefined ? undefined : Number(v));

function toRecord(x: any): RunRecord {
  return {
    runId: x.run_id, projectId: x.project_id, workflowId: x.workflow_id, runKind: x.run_kind, trigger: x.trigger,
    ...(x.parent_run_id ? { parentRunId: x.parent_run_id } : {}), ...(x.module_run_id ? { moduleRunId: x.module_run_id } : {}),
    ...(x.quote_usd !== null ? { quoteUsd: num(x.quote_usd)! } : {}), ...(x.ceiling_usd !== null ? { ceilingUsd: num(x.ceiling_usd)! } : {}),
    startedAt: x.started_at, status: x.status, ...(x.stop_reason ? { stopReason: x.stop_reason } : {}), counts: x.counts ?? {}, attempt: x.attempt,
    ...(x.finished_at ? { finishedAt: x.finished_at } : {}), ...(x.pack_ref ? { packRef: x.pack_ref } : {}),
  };
}

const toStep = (x: any): StepRow => ({
  stepId: x.step_id, attempt: x.attempt, status: x.status,
  ...(x.started_at ? { startedAt: x.started_at } : {}), ...(x.ended_at ? { endedAt: x.ended_at } : {}), ...(x.error_code ? { errorCode: x.error_code } : {}),
});

/** The run store on app.runs, app.run_steps and the app.run_costs view (0035). Every query filters by project_id. */
export function pgRunStore(pool: pg.Pool): RunStore & RunSweepStore & RunStepsPruneStore {
  return {
    async start(input) {
      const r = RunStart.parse(input);
      const q = await pool.query(
        `INSERT INTO app.runs (run_id, project_id, workflow_id, run_kind, trigger, parent_run_id, module_run_id, status, quote_usd, ceiling_usd, started_at, heartbeat_at, pack_ref)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'running',$8,$9,$10,$10,$11) ON CONFLICT (run_id) DO NOTHING`,
        [r.runId, r.projectId, r.workflowId, r.runKind, r.trigger, r.parentRunId ?? null, r.moduleRunId ?? null, r.quoteUsd ?? null, r.ceilingUsd ?? null, r.startedAt, r.packRef ?? null]);
      return { created: (q.rowCount ?? 0) > 0 };
    },
    async finish(projectId, runId, input) {
      ProjectId.parse(projectId);
      const f = RunFinish.parse(input);
      // H3: an abandoned row is final (the sweep already released its hold), so a late onFinish leaves it as it is.
      const q = await pool.query("UPDATE app.runs SET status = $3, stop_reason = $4, counts = $5, finished_at = $6 WHERE run_id = $1 AND project_id = $2 AND status <> 'abandoned'",
        [runId, projectId, f.status, f.stopReason ?? null, JSON.stringify(f.counts ?? {}), f.status === "suspended" ? null : f.finishedAt]);
      return (q.rowCount ?? 0) > 0;
    },
    async resume(projectId, runId) {
      ProjectId.parse(projectId);
      const q = await pool.query("UPDATE app.runs SET status = 'running', attempt = attempt + 1, finished_at = NULL, heartbeat_at = now() WHERE run_id = $1 AND project_id = $2 AND status IN ('suspended','running')", [runId, projectId]);
      return (q.rowCount ?? 0) > 0;
    },
    async get(projectId, runId) {
      ProjectId.parse(projectId);
      const q = await pool.query("SELECT * FROM app.runs WHERE run_id = $1 AND project_id = $2", [runId, projectId]);
      return q.rows[0] ? toRecord(q.rows[0]) : undefined;
    },
    async list(projectId, input = {}) {
      ProjectId.parse(projectId);
      const l = ListOptions.parse(input);
      const q = await pool.query("SELECT * FROM app.runs WHERE project_id = $1 AND ($2::timestamptz IS NULL OR started_at >= $2) ORDER BY started_at DESC, run_id LIMIT $3",
        [projectId, l.since ?? null, l.limit ?? DEFAULT_LIST_LIMIT]);
      return q.rows.map(toRecord);
    },
    async putSteps(projectId, runId, input) {
      ProjectId.parse(projectId);
      const rows = input.map((s) => StepRow.parse(s));
      if (!rows.length) return;
      // One statement: the UPDATE finds the run only when it is this project's, so another project's id writes no row. It also stamps the
      // run's progress time (heartbeat_at, 0038), which keeps the H19 abandon sweep off a run that is still writing steps.
      await pool.query(
        `WITH r AS (UPDATE app.runs SET heartbeat_at = now() WHERE run_id = $1 AND project_id = $2 RETURNING run_id, project_id)
         INSERT INTO app.run_steps (run_id, project_id, step_id, attempt, status, started_at, ended_at, error_code)
         SELECT r.run_id, r.project_id, s.step_id, s.attempt, s.status, s.started_at, s.ended_at, s.error_code
         FROM r, jsonb_to_recordset($3::jsonb) AS s(step_id text, attempt int, status text, started_at timestamptz, ended_at timestamptz, error_code text)
         ON CONFLICT (run_id, step_id, attempt) DO UPDATE SET status = EXCLUDED.status, started_at = EXCLUDED.started_at, ended_at = EXCLUDED.ended_at, error_code = EXCLUDED.error_code`,
        [runId, projectId, JSON.stringify(rows.map((s) => ({ step_id: s.stepId, attempt: s.attempt, status: s.status, started_at: s.startedAt ?? null, ended_at: s.endedAt ?? null, error_code: s.errorCode ?? null })))]);
    },
    async steps(projectId, runId) {
      ProjectId.parse(projectId);
      const q = await pool.query("SELECT * FROM app.run_steps WHERE run_id = $1 AND project_id = $2 ORDER BY started_at ASC NULLS LAST, step_id, attempt", [runId, projectId]);
      return q.rows.map(toStep);
    },
    async cost(projectId, runId) {
      ProjectId.parse(projectId);
      const q = await pool.query("SELECT * FROM app.run_costs WHERE run_id = $1 AND project_id = $2", [runId, projectId]);
      const x = q.rows[0];
      return x ? { usd: Number(x.usd), inputTokens: Number(x.input_tokens), outputTokens: Number(x.output_tokens), modelCalls: Number(x.model_calls), pages: Number(x.pages), paidCalls: Number(x.paid_calls) } : undefined;
    },
    async abandonStale(input) {
      const a = AbandonStale.parse(input);
      // One conditional UPDATE: SKIP LOCKED leaves rows another sweep is claiming, and the outer status check means a row that ended (or was
      // claimed) since the subquery read it is left alone. Two servers sweeping at once therefore never both return the same run.
      const q = await pool.query(
        `UPDATE app.runs r SET status = 'abandoned', stop_reason = $3, finished_at = $2
         FROM (SELECT run_id FROM app.runs WHERE status = 'running' AND coalesce(heartbeat_at, started_at) < $1
               ORDER BY started_at LIMIT $4 FOR UPDATE SKIP LOCKED) s
         WHERE r.run_id = s.run_id AND r.status = 'running'
         RETURNING r.run_id, r.project_id, r.module_run_id`,
        [a.before, a.now, a.stopReason, a.limit]);
      return q.rows.map((x) => ({ runId: x.run_id, projectId: x.project_id, ...(x.module_run_id ? { moduleRunId: x.module_run_id } : {}) }));
    },
    async pruneSteps(input) {
      const o = PruneSteps.parse(input);
      // One batch, matched on the primary key. No index on the age: a daily pass over a table this size is a cheap sequential scan (H3 row).
      const q = await pool.query(
        `DELETE FROM app.run_steps s USING (
           SELECT x.run_id, x.step_id, x.attempt FROM app.run_steps x JOIN app.runs r ON r.run_id = x.run_id
           WHERE coalesce(x.ended_at, x.started_at, r.started_at) < $1 LIMIT $2) d
         WHERE s.run_id = d.run_id AND s.step_id = d.step_id AND s.attempt = d.attempt`,
        [o.before, o.limit]);
      return q.rowCount ?? 0;
    },
  };
}
