import { Decision, ListInput, type DecisionLogStore } from "./store";

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

const SQL = `SELECT project_id, source, source_id, at, gate, status, report_id, section_id, value, reason, version, created_by
FROM app.decision_log WHERE project_id = $1 ORDER BY at DESC, source COLLATE "C", source_id COLLATE "C" DESC LIMIT $2`;

/** One view row to the contract; each row is checked by the strict schema, so a broken row throws rather than leaking through. */
function toDecision(r: any): Decision {
  const b = { source: r.source, projectId: r.project_id, id: r.source_id, at: r.at };
  if (r.source === "inbox") return Decision.parse({ ...b, gate: r.gate, status: r.status });
  if (r.source === "report_feedback") return Decision.parse({ ...b, reportId: r.report_id, sectionId: r.section_id, value: r.value, reason: r.reason });
  return Decision.parse({ ...b, version: r.version, createdBy: r.created_by });
}

/** Reads app.decision_log (migration 0039) only, never its base tables. */
export function pgDecisionLogStore(pool: Queryable): DecisionLogStore {
  return {
    async list(projectId, opts = {}) {
      const q = ListInput.parse({ projectId, limit: opts.limit });
      return (await pool.query(SQL, [q.projectId, q.limit])).rows.map(toDecision);
    },
  };
}
