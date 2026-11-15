import type pg from "pg";
import type { SpendEvent, SpendStore } from "./store";

const monthStart = (m: string) => `${m}-01T00:00:00Z`;
const nextMonthStart = (m: string) => { const [y, mo] = m.split("-").map(Number) as [number, number]; return new Date(Date.UTC(y, mo, 1)).toISOString(); };

export function pgSpendStore(pool: pg.Pool): SpendStore {
  const sum = async (month: string, projectId?: string): Promise<number> => {
    const r = projectId === undefined
      ? await pool.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events WHERE at >= $1 AND at < $2", [monthStart(month), nextMonthStart(month)])
      : await pool.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events WHERE project_id = $3 AND at >= $1 AND at < $2", [monthStart(month), nextMonthStart(month), projectId]);
    return Number(r.rows[0].s);
  };
  return {
    async append(e) {
      await pool.query("INSERT INTO app.spend_events (project_id, run_kind, run_id, kind, model_id, input_tokens, output_tokens, usd, at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)",
        [e.projectId, e.runKind, e.runId, e.kind, e.modelId ?? null, Math.round(e.inputTokens), Math.round(e.outputTokens), e.usd, e.at]);
    },
    async events(projectId) {
      const r = await pool.query("SELECT * FROM app.spend_events WHERE project_id = $1 ORDER BY id", [projectId]);
      return r.rows.map((x: any): SpendEvent => ({ projectId: x.project_id, runKind: x.run_kind, runId: x.run_id, kind: x.kind, ...(x.model_id ? { modelId: x.model_id } : {}), inputTokens: x.input_tokens, outputTokens: x.output_tokens, usd: Number(x.usd), at: x.at }));
    },
    monthSpend: (p, month) => sum(month, p),
    totalSpend: (month) => sum(month),
    async limit(p) {
      const r = await pool.query("SELECT max_usd_month FROM app.project_limits WHERE project_id = $1", [p]);
      return r.rows[0] ? Number(r.rows[0].max_usd_month) : undefined;
    },
    async setLimit(p, v) {
      await pool.query("INSERT INTO app.project_limits (project_id, max_usd_month) VALUES ($1,$2) ON CONFLICT (project_id) DO UPDATE SET max_usd_month = EXCLUDED.max_usd_month, updated_at = now()", [p, v]);
    },
    async hold(a) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT pg_advisory_xact_lock(hashtext('app.spend_hold'))"); // one holder at a time: two runs cannot both read the same room
        await c.query("DELETE FROM app.spend_holds WHERE run_id = $1 OR expires_at <= $2", [a.runId, a.now]);
        const from = monthStart(a.month), to = nextMonthStart(a.month);
        const q = async (project: boolean) => {
          const spent = project
            ? await c.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events WHERE at >= $1 AND at < $2 AND project_id = $3", [from, to, a.projectId])
            : await c.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events WHERE at >= $1 AND at < $2", [from, to]);
          const held = project
            ? await c.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_holds WHERE expires_at > $1 AND project_id = $2", [a.now, a.projectId])
            : await c.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_holds WHERE expires_at > $1", [a.now]);
          return Number(spent.rows[0].s) + Number(held.rows[0].s);
        };
        if ((await q(true)) + a.usd > a.projectCapUsd + 1e-9) { await c.query("ROLLBACK"); return { ok: false, reason: "monthly_cap" } as const; }
        if ((await q(false)) + a.usd > a.totalCapUsd + 1e-9) { await c.query("ROLLBACK"); return { ok: false, reason: "total_cap" } as const; }
        await c.query("INSERT INTO app.spend_holds (run_id, project_id, usd, expires_at) VALUES ($1,$2,$3,$4)", [a.runId, a.projectId, a.usd, new Date(a.now.getTime() + a.ttlMs)]);
        await c.query("COMMIT");
        return { ok: true } as const;
      } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
    },
    async release(runId) { await pool.query("DELETE FROM app.spend_holds WHERE run_id = $1", [runId]); },
  };
}
