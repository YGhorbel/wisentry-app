import type pg from "pg";

/** Step J-d: the monitor's run log and its alerts. Numbers and ids only. Every method is scoped by project id. */
export const newMonitorRunId = (): string => `mrun_${suffix()}`;
export const newAlertId = (): string => `alr_${suffix()}`;
export const ALERT_ID_RE = /^alr_[a-z0-9]{20}$/;
function suffix(): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  let s = "";
  for (let i = 0; i < 20; i++) s += a[Math.floor(Math.random() * a.length)];
  return s;
}

export const ALERT_RULES = ["theme_recurring", "theme_growing", "visibility_drop", "competitor_entered", "competitor_event"] as const;
export type AlertRule = (typeof ALERT_RULES)[number];
export type SubjectKind = "theme" | "entity" | "event";
export type AlertStatus = "routed" | "counted" | "suppressed";
export type NumberMap = Record<string, number | string | boolean | null>;
export type MonitorRunStatus = "running" | "done" | "failed" | "cancelled";

/** What the run saw at its end: the next run raises an alert only where this differs. */
export type Snapshot = {
  themes: Record<string, { recurring: boolean; growing: boolean; items14: number; days: number; sources: number; items7: number; prev7: number }>;
  vis: { dropping: boolean; entered: string[] };
};
export type MonitorRunRow = { id: string; projectId: string; runKey: string; day: string; status: MonitorRunStatus; stopReason?: string; attempt: number; counts: Record<string, number>; costUsd: number | null; snapshot?: Snapshot; startedAt: Date; finishedAt?: Date };
export type ClaimResult = { kind: "new" | "resumed"; runId: string; attempt: number } | { kind: "duplicate"; runId: string; status: MonitorRunStatus };
export type AlertRow = {
  id: string; projectId: string; runId: string; rule: AlertRule; subjectKind: SubjectKind; subjectId: string; day: string;
  before: NumberMap; after: NumberMap; evidenceIds: string[]; status: AlertStatus; reason?: string; createdAt: Date;
};
export type NewAlert = Omit<AlertRow, "id" | "createdAt"> & { now: Date };
export const STALE_MONITOR_RUN_MS = 30 * 60_000;

export interface MonitorStore {
  /** One run per project and key. A failed run, or a `running` one older than `staleAfterMs`, is taken over with attempt + 1. */
  claimRun(r: { projectId: string; runKey: string; day: string; now: Date; staleAfterMs?: number }): Promise<ClaimResult>;
  finishRun(projectId: string, runId: string, f: { status: Exclude<MonitorRunStatus, "running">; stopReason?: string; counts: Record<string, number>; costUsd: number | null; snapshot?: Snapshot; now: Date }): Promise<void>;
  getRun(projectId: string, runId: string): Promise<MonitorRunRow | undefined>;
  /** The snapshot of the latest finished run before `day`, or undefined when there is none (the first run only records a baseline). */
  lastSnapshot(projectId: string, beforeDay: string): Promise<Snapshot | undefined>;
  /** Stores an alert. The same (project, rule, subject, day) is stored once: a resumed run does not repeat it (created = false). */
  insertAlert(a: NewAlert): Promise<{ id: string; created: boolean }>;
  /** The latest day on which an alert of this rule and subject was raised and not suppressed (the cooldown looks at this). */
  lastAlertDay(projectId: string, rule: AlertRule, subjectId: string): Promise<string | undefined>;
  listAlerts(projectId: string, q?: { status?: AlertStatus; limit?: number }): Promise<AlertRow[]>;
  getAlert(projectId: string, id: string): Promise<AlertRow | undefined>;
}

export function memoryMonitorStore(): MonitorStore {
  const runs: MonitorRunRow[] = [];
  const alerts: AlertRow[] = [];
  return {
    async claimRun({ projectId, runKey, day, now, staleAfterMs = STALE_MONITOR_RUN_MS }) {
      const cur = runs.find((r) => r.projectId === projectId && r.runKey === runKey);
      if (!cur) {
        const row: MonitorRunRow = { id: newMonitorRunId(), projectId, runKey, day, status: "running", attempt: 1, counts: {}, costUsd: null, startedAt: now };
        runs.push(row);
        return { kind: "new", runId: row.id, attempt: 1 };
      }
      if (cur.status === "failed" || (cur.status === "running" && cur.startedAt.getTime() < now.getTime() - staleAfterMs)) {
        Object.assign(cur, { status: "running", attempt: cur.attempt + 1, startedAt: now, finishedAt: undefined });
        return { kind: "resumed", runId: cur.id, attempt: cur.attempt };
      }
      return { kind: "duplicate", runId: cur.id, status: cur.status };
    },
    async finishRun(projectId, runId, f) {
      const r = runs.find((x) => x.projectId === projectId && x.id === runId);
      if (!r) throw new Error("run not found in this project");
      Object.assign(r, { status: f.status, stopReason: f.stopReason, counts: f.counts, costUsd: f.costUsd, snapshot: f.snapshot, finishedAt: f.now });
    },
    async getRun(projectId, runId) { const r = runs.find((x) => x.projectId === projectId && x.id === runId); return r && structuredClone(r); },
    async lastSnapshot(projectId, beforeDay) {
      const done = runs.filter((r) => r.projectId === projectId && r.status === "done" && r.snapshot && r.day < beforeDay).sort((a, b) => (a.day < b.day ? 1 : -1));
      return done[0]?.snapshot && structuredClone(done[0].snapshot);
    },
    async insertAlert(a) {
      const dup = alerts.find((x) => x.projectId === a.projectId && x.rule === a.rule && x.subjectId === a.subjectId && x.day === a.day);
      if (dup) return { id: dup.id, created: false };
      if (!runs.some((r) => r.projectId === a.projectId && r.id === a.runId)) throw new Error("run not found in this project");
      const { now, ...rest } = a;
      const row: AlertRow = { ...structuredClone(rest), id: newAlertId(), createdAt: now };
      alerts.push(row);
      return { id: row.id, created: true };
    },
    async lastAlertDay(projectId, rule, subjectId) {
      return alerts.filter((x) => x.projectId === projectId && x.rule === rule && x.subjectId === subjectId && x.status !== "suppressed").map((x) => x.day).sort().pop();
    },
    async listAlerts(projectId, q = {}) {
      return alerts.filter((x) => x.projectId === projectId && (!q.status || x.status === q.status)).sort((a, b) => (a.day === b.day ? (a.id < b.id ? 1 : -1) : a.day < b.day ? 1 : -1)).slice(0, q.limit ?? 100).map((x) => structuredClone(x));
    },
    async getAlert(projectId, id) { const x = alerts.find((a) => a.projectId === projectId && a.id === id); return x && structuredClone(x); },
  };
}

const toAlert = (x: any): AlertRow => ({
  id: x.id, projectId: x.project_id, runId: x.run_id, rule: x.rule, subjectKind: x.subject_kind, subjectId: x.subject_id, day: x.day, before: x.before, after: x.after,
  evidenceIds: x.evidence_ids, status: x.status, ...(x.reason ? { reason: x.reason } : {}), createdAt: x.created_at,
});
const ALERT_COLS = "id, project_id, run_id, rule, subject_kind, subject_id, to_char(day,'YYYY-MM-DD') AS day, before, after, evidence_ids, status, reason, created_at";

export function pgMonitorStore(pool: pg.Pool): MonitorStore {
  return {
    async claimRun({ projectId, runKey, day, now, staleAfterMs = STALE_MONITOR_RUN_MS }) {
      const ins = await pool.query("INSERT INTO app.monitor_runs (id, project_id, run_key, day, status, attempt, started_at) VALUES ($1,$2,$3,$4,'running',1,$5) ON CONFLICT (project_id, run_key) DO NOTHING RETURNING id", [newMonitorRunId(), projectId, runKey, day, now]);
      if (ins.rows[0]) return { kind: "new", runId: ins.rows[0].id, attempt: 1 };
      const take = await pool.query(
        "UPDATE app.monitor_runs SET status = 'running', attempt = attempt + 1, started_at = $3, finished_at = NULL WHERE project_id = $1 AND run_key = $2 AND (status = 'failed' OR (status = 'running' AND started_at < $4)) RETURNING id, attempt",
        [projectId, runKey, now, new Date(now.getTime() - staleAfterMs)],
      );
      if (take.rows[0]) return { kind: "resumed", runId: take.rows[0].id, attempt: take.rows[0].attempt };
      const cur = await pool.query("SELECT id, status FROM app.monitor_runs WHERE project_id = $1 AND run_key = $2", [projectId, runKey]);
      if (!cur.rows[0]) throw new Error("run row vanished while claiming");
      return { kind: "duplicate", runId: cur.rows[0].id, status: cur.rows[0].status as MonitorRunStatus };
    },
    async finishRun(projectId, runId, f) {
      const r = await pool.query("UPDATE app.monitor_runs SET status = $3, stop_reason = $4, counts = $5, cost_usd = $6, snapshot = $7, finished_at = $8 WHERE project_id = $1 AND id = $2", [projectId, runId, f.status, f.stopReason ?? null, JSON.stringify(f.counts), f.costUsd, f.snapshot ? JSON.stringify(f.snapshot) : null, f.now]);
      if (!r.rowCount) throw new Error("run not found in this project");
    },
    async getRun(projectId, runId) {
      const r = await pool.query("SELECT id, project_id, run_key, to_char(day,'YYYY-MM-DD') AS day, status, stop_reason, attempt, counts, cost_usd, snapshot, started_at, finished_at FROM app.monitor_runs WHERE project_id = $1 AND id = $2", [projectId, runId]);
      const x = r.rows[0];
      return x && { id: x.id, projectId: x.project_id, runKey: x.run_key, day: x.day, status: x.status, ...(x.stop_reason ? { stopReason: x.stop_reason } : {}), attempt: x.attempt, counts: x.counts, costUsd: x.cost_usd === null ? null : Number(x.cost_usd), ...(x.snapshot ? { snapshot: x.snapshot } : {}), startedAt: x.started_at, ...(x.finished_at ? { finishedAt: x.finished_at } : {}) };
    },
    async lastSnapshot(projectId, beforeDay) {
      const r = await pool.query("SELECT snapshot FROM app.monitor_runs WHERE project_id = $1 AND status = 'done' AND snapshot IS NOT NULL AND day < $2 ORDER BY day DESC LIMIT 1", [projectId, beforeDay]);
      return r.rows[0]?.snapshot as Snapshot | undefined;
    },
    async insertAlert(a) {
      const id = newAlertId();
      const r = await pool.query(
        `INSERT INTO app.monitor_alerts (id, project_id, run_id, rule, subject_kind, subject_id, day, before, after, evidence_ids, status, reason, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) ON CONFLICT (project_id, rule, subject_id, day) DO NOTHING RETURNING id`,
        [id, a.projectId, a.runId, a.rule, a.subjectKind, a.subjectId, a.day, JSON.stringify(a.before), JSON.stringify(a.after), a.evidenceIds, a.status, a.reason ?? null, a.now],
      );
      if (r.rows[0]) return { id, created: true };
      const cur = await pool.query("SELECT id FROM app.monitor_alerts WHERE project_id = $1 AND rule = $2 AND subject_id = $3 AND day = $4", [a.projectId, a.rule, a.subjectId, a.day]);
      return { id: cur.rows[0].id, created: false };
    },
    async lastAlertDay(projectId, rule, subjectId) {
      const r = await pool.query("SELECT to_char(max(day),'YYYY-MM-DD') AS d FROM app.monitor_alerts WHERE project_id = $1 AND rule = $2 AND subject_id = $3 AND status <> 'suppressed'", [projectId, rule, subjectId]);
      return r.rows[0]?.d ?? undefined;
    },
    async listAlerts(projectId, q = {}) {
      const r = await pool.query(`SELECT ${ALERT_COLS} FROM app.monitor_alerts WHERE project_id = $1 AND ($2::text IS NULL OR status = $2) ORDER BY day DESC, id DESC LIMIT $3`, [projectId, q.status ?? null, Math.min(q.limit ?? 100, 500)]);
      return r.rows.map(toAlert);
    },
    async getAlert(projectId, id) {
      const r = await pool.query(`SELECT ${ALERT_COLS} FROM app.monitor_alerts WHERE project_id = $1 AND id = $2`, [projectId, id]);
      return r.rows[0] ? toAlert(r.rows[0]) : undefined;
    },
  };
}
