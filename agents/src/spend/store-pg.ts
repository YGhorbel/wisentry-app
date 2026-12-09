import type pg from "pg";
import { linkupGrantOf, type HoldInput, type SpendEvent, type SpendStore } from "./store";

type Range = { from: string; to: string };
const monthRange = (m: string): Range => { const [y, mo] = m.split("-").map(Number) as [number, number]; return { from: new Date(Date.UTC(y, mo - 1, 1)).toISOString(), to: new Date(Date.UTC(y, mo, 1)).toISOString() }; };
const dayRange = (d: string): Range => { const t = Date.parse(`${d}T00:00:00Z`); return { from: new Date(t).toISOString(), to: new Date(t + 86_400_000).toISOString() }; };
type Q = Pick<pg.Pool, "query">;

const spentIn = async (db: Q, r: Range, projectId?: string): Promise<number> => {
  const res = projectId === undefined
    ? await db.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events WHERE at >= $1 AND at < $2", [r.from, r.to])
    : await db.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events WHERE at >= $1 AND at < $2 AND project_id = $3", [r.from, r.to, projectId]);
  return Number(res.rows[0].s);
};

/** #192 Q5: today's Linkup dollars (spend_events.vendor) plus the Linkup grants of live holds, for one project or all. */
const linkupDay = async (db: Q, a: HoldInput, r: Range, project: boolean): Promise<number> => {
  const ev = project
    ? await db.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events WHERE at >= $1 AND at < $2 AND vendor = 'linkup' AND project_id = $3", [r.from, r.to, a.projectId])
    : await db.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_events WHERE at >= $1 AND at < $2 AND vendor = 'linkup'", [r.from, r.to]);
  const hd = project
    ? await db.query("SELECT coalesce(sum(linkup_usd),0) AS s FROM app.spend_holds WHERE expires_at > $1 AND project_id = $2", [a.now, a.projectId])
    : await db.query("SELECT coalesce(sum(linkup_usd),0) AS s FROM app.spend_holds WHERE expires_at > $1", [a.now]);
  return Number(ev.rows[0].s) + Number(hd.rows[0].s);
};

export function pgSpendStore(pool: pg.Pool): SpendStore {
  return {
    async append(e) {
      await pool.query("INSERT INTO app.spend_events (project_id, run_kind, run_id, kind, model_id, input_tokens, output_tokens, usd, at, wf_run_id, vendor) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        [e.projectId, e.runKind, e.runId, e.kind, e.modelId ?? null, Math.round(e.inputTokens), Math.round(e.outputTokens), e.usd, e.at, e.wfRunId ?? null, e.vendor ?? null]);
    },
    async events(projectId) {
      const r = await pool.query("SELECT * FROM app.spend_events WHERE project_id = $1 ORDER BY id", [projectId]);
      return r.rows.map((x: any): SpendEvent => ({ projectId: x.project_id, runKind: x.run_kind, runId: x.run_id, kind: x.kind, ...(x.model_id ? { modelId: x.model_id } : {}), inputTokens: x.input_tokens, outputTokens: x.output_tokens, usd: Number(x.usd), at: x.at, ...(x.wf_run_id ? { wfRunId: x.wf_run_id } : {}), ...(x.vendor === "linkup" ? { vendor: "linkup" as const } : {}) }));
    },
    monthSpend: (p, month) => spentIn(pool, monthRange(month), p),
    totalSpend: (month) => spentIn(pool, monthRange(month)),
    daySpend: (p, day) => spentIn(pool, dayRange(day), p),
    totalDaySpend: (day) => spentIn(pool, dayRange(day)),
    async limit(p) {
      const r = await pool.query("SELECT max_usd_month FROM app.project_limits WHERE project_id = $1", [p]);
      const v = r.rows[0]?.max_usd_month;
      return v === null || v === undefined ? undefined : Number(v); // NULL: the row holds only day settings (0036)
    },
    async setLimit(p, v) {
      await pool.query("INSERT INTO app.project_limits (project_id, max_usd_month) VALUES ($1,$2) ON CONFLICT (project_id) DO UPDATE SET max_usd_month = EXCLUDED.max_usd_month, updated_at = now()", [p, v]);
    },
    async dayLimit(p, day) {
      // The raise is compared to the day in SQL, so no date value is parsed in node.
      const r = await pool.query("SELECT max_usd_day, CASE WHEN day_raise_on = $2::date THEN day_raise_usd ELSE 0 END AS raise FROM app.project_limits WHERE project_id = $1", [p, day]);
      const x = r.rows[0];
      return { ...(x?.max_usd_day !== null && x?.max_usd_day !== undefined ? { maxUsd: Number(x.max_usd_day) } : {}), raiseUsd: x ? Number(x.raise) : 0 };
    },
    async setDayLimit(p, v) {
      await pool.query("INSERT INTO app.project_limits (project_id, max_usd_day) VALUES ($1,$2) ON CONFLICT (project_id) DO UPDATE SET max_usd_day = EXCLUDED.max_usd_day, updated_at = now()", [p, v]);
    },
    async raiseDay(p, day, usd) {
      await pool.query(
        "INSERT INTO app.project_limits (project_id, day_raise_usd, day_raise_on) VALUES ($1,$3,$2::date) ON CONFLICT (project_id) DO UPDATE SET day_raise_usd = CASE WHEN app.project_limits.day_raise_on = EXCLUDED.day_raise_on THEN app.project_limits.day_raise_usd + EXCLUDED.day_raise_usd ELSE EXCLUDED.day_raise_usd END, day_raise_on = EXCLUDED.day_raise_on, updated_at = now()",
        [p, day, usd]);
    },
    async hold(a) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        await c.query("SELECT pg_advisory_xact_lock(hashtext('app.spend_hold'))"); // one holder at a time: two runs cannot both read the same room
        await c.query("DELETE FROM app.spend_holds WHERE run_id = $1 OR expires_at <= $2", [a.runId, a.now]);
        const held = async (project: boolean) => Number((project
          ? await c.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_holds WHERE expires_at > $1 AND project_id = $2", [a.now, a.projectId])
          : await c.query("SELECT coalesce(sum(usd),0) AS s FROM app.spend_holds WHERE expires_at > $1", [a.now])).rows[0].s);
        // Every live hold counts toward the day and the month: a hold lives an hour at most, so it belongs to the day it was taken.
        const room = async (r: Range, project: boolean) => (await spentIn(c, r, project ? a.projectId : undefined)) + (await held(project));
        const day = dayRange(a.day), month = monthRange(a.month);
        const checks = [
          [day, false, a.totalDayCapUsd, "total_day_cap"], [day, true, a.projectDayCapUsd, "day_cap"], // H21c: the total day cap first
          [month, true, a.projectCapUsd, "monthly_cap"], [month, false, a.totalCapUsd, "total_cap"],
        ] as const;
        for (const [r, project, cap, reason] of checks) {
          if ((await room(r, project)) + a.usd > cap + 1e-9) { await c.query("ROLLBACK"); return { ok: false, reason } as const; }
        }
        // #192 Q5: the Linkup grant, read under the same lock, so two runs cannot both take the last Linkup dollars. It never refuses the hold.
        const linkup = a.linkup ? linkupGrantOf(a.usd, a.linkup.projectDayCapUsd - (await linkupDay(c, a, day, true)), a.linkup.totalDayCapUsd - (await linkupDay(c, a, day, false))) : undefined;
        await c.query("INSERT INTO app.spend_holds (run_id, project_id, usd, linkup_usd, expires_at) VALUES ($1,$2,$3,$4,$5)", [a.runId, a.projectId, a.usd, linkup?.usd ?? 0, new Date(a.now.getTime() + a.ttlMs)]);
        await c.query("COMMIT");
        return linkup ? { ok: true, linkup } as const : { ok: true } as const;
      } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; } finally { c.release(); }
    },
    async release(runId) { await pool.query("DELETE FROM app.spend_holds WHERE run_id = $1", [runId]); },
  };
}
