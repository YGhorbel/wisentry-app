import type pg from "pg";
import type { Observation } from "./rules";
import type { MemberRow, ThemeStore } from "./store";

/** Step J-b: per theme and day counts, rebuilt from the theme's members. Safe to run twice; a rebuild replaces the theme's rows. */
export interface ObservationStore {
  replace(projectId: string, themeId: string, obs: Observation[]): Promise<void>;
  /** Rows of one theme from `fromDay` on (YYYY-MM-DD), oldest first. */
  list(projectId: string, themeId: string, fromDay?: string): Promise<Observation[]>;
  /** Rows of every active theme of the project from `fromDay` on, by theme id. */
  listAll(projectId: string, fromDay?: string): Promise<Map<string, Observation[]>>;
}

export function computeObservations(members: Pick<MemberRow, "day" | "sourceKey">[]): Observation[] {
  const byDay = new Map<string, Record<string, number>>();
  for (const m of members) {
    const c = byDay.get(m.day) ?? {};
    c[m.sourceKey] = (c[m.sourceKey] ?? 0) + 1;
    byDay.set(m.day, c);
  }
  return [...byDay.entries()].sort(([a], [b]) => (a < b ? -1 : 1)).map(([day, sourceCounts]) => ({ day, items: Object.values(sourceCounts).reduce((n, x) => n + x, 0), sources: Object.keys(sourceCounts).length, sourceCounts }));
}

export async function rebuildObservations(deps: { themes: Pick<ThemeStore, "getMembers">; obs: ObservationStore }, projectId: string, themeId: string): Promise<Observation[]> {
  const obs = computeObservations(await deps.themes.getMembers(projectId, themeId));
  await deps.obs.replace(projectId, themeId, obs);
  return obs;
}

export function memoryObservationStore(): ObservationStore {
  const rows = new Map<string, Observation[]>(); // project \0 theme -> rows
  const key = (p: string, t: string) => `${p}\0${t}`;
  return {
    async replace(p, t, obs) { rows.set(key(p, t), obs.map((o) => ({ ...o, sourceCounts: { ...o.sourceCounts } }))); },
    async list(p, t, from) { return (rows.get(key(p, t)) ?? []).filter((o) => !from || o.day >= from).map((o) => ({ ...o })); },
    async listAll(p, from) {
      const out = new Map<string, Observation[]>();
      for (const [k, v] of rows) { const [proj, theme] = k.split("\0"); if (proj === p) out.set(theme!, v.filter((o) => !from || o.day >= from)); }
      return out;
    },
  };
}

export function pgObservationStore(pool: pg.Pool): ObservationStore {
  const toObs = (x: any): Observation => ({ day: x.day, items: x.items, sources: x.sources, sourceCounts: x.source_counts });
  const SEL = "SELECT theme_id, to_char(day, 'YYYY-MM-DD') AS day, items, sources, source_counts FROM app.theme_observations";
  return {
    async replace(p, t, obs) {
      const c = await pool.connect();
      try {
        await c.query("BEGIN");
        const own = await c.query("SELECT 1 FROM app.monitor_themes WHERE project_id = $1 AND id = $2 FOR UPDATE", [p, t]);
        if (!own.rowCount) throw new Error("theme not found in this project");
        await c.query("DELETE FROM app.theme_observations WHERE project_id = $1 AND theme_id = $2", [p, t]);
        for (const o of obs) await c.query("INSERT INTO app.theme_observations (project_id, theme_id, day, items, sources, source_counts) VALUES ($1,$2,$3,$4,$5,$6)", [p, t, o.day, o.items, o.sources, JSON.stringify(o.sourceCounts)]);
        await c.query("COMMIT");
      } catch (e) { await c.query("ROLLBACK").catch(() => undefined); throw e; } finally { c.release(); }
    },
    async list(p, t, from) {
      const r = await pool.query(`${SEL} WHERE project_id = $1 AND theme_id = $2 AND ($3::date IS NULL OR day >= $3) ORDER BY day`, [p, t, from ?? null]);
      return r.rows.map(toObs);
    },
    async listAll(p, from) {
      const r = await pool.query(`${SEL} WHERE project_id = $1 AND ($2::date IS NULL OR day >= $2) ORDER BY theme_id, day`, [p, from ?? null]);
      const out = new Map<string, Observation[]>();
      for (const x of r.rows) out.set(x.theme_id, [...(out.get(x.theme_id) ?? []), toObs(x)]);
      return out;
    },
  };
}
