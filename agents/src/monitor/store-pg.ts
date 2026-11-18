import type pg from "pg";
import { MONITOR_THEME_ID_RE, checkCentroid, checkMembers, newMonitorThemeId, type MemberRow, type MonitorTheme, type ThemeStore } from "./store";

const vecLiteral = (v: number[]): string => `[${v.join(",")}]`;
const COLS = "id, project_id, label, centroid::text AS centroid, size, to_char(first_day, 'YYYY-MM-DD') AS first_day, to_char(last_day, 'YYYY-MM-DD') AS last_day, status, seeded_from";
const toTheme = (x: any): MonitorTheme => ({
  id: x.id, projectId: x.project_id, label: x.label ?? undefined, centroid: JSON.parse(x.centroid) as number[], size: x.size,
  firstDay: x.first_day, lastDay: x.last_day, status: x.status, seededFrom: x.seeded_from ?? undefined,
});

export function pgThemeStore(pool: pg.Pool): ThemeStore {
  async function insertMembers(c: pg.PoolClient, projectId: string, themeId: string, ms: MemberRow[]): Promise<void> {
    for (const m of ms) {
      await c.query(
        "INSERT INTO app.monitor_theme_members (project_id, theme_id, evidence_id, day, source_key, sim) VALUES ($1,$2,$3,$4,$5,$6) ON CONFLICT (project_id, evidence_id) DO NOTHING",
        [projectId, themeId, m.evidenceId, m.day, m.sourceKey, m.sim],
      );
    }
  }
  /** Size and the day range always come from the member rows, so they cannot drift from them. */
  const refresh = (c: pg.PoolClient, projectId: string, themeId: string, centroid: number[]) => c.query(
    `UPDATE app.monitor_themes t SET centroid = $3::vector, size = s.n, first_day = s.lo, last_day = s.hi
       FROM (SELECT count(*)::int AS n, min(day) AS lo, max(day) AS hi FROM app.monitor_theme_members WHERE project_id = $1 AND theme_id = $2) s
      WHERE t.project_id = $1 AND t.id = $2 AND s.n > 0`,
    [projectId, themeId, vecLiteral(centroid)],
  );
  async function tx<T>(fn: (c: pg.PoolClient) => Promise<T>): Promise<T> {
    const c = await pool.connect();
    try {
      await c.query("BEGIN");
      const r = await fn(c);
      await c.query("COMMIT");
      return r;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }
  return {
    async listActive(projectId) {
      const r = await pool.query(`SELECT ${COLS} FROM app.monitor_themes WHERE project_id = $1 AND status = 'active' ORDER BY id`, [projectId]);
      return r.rows.map(toTheme);
    },
    async getTheme(projectId, id) {
      if (!MONITOR_THEME_ID_RE.test(id)) return undefined;
      const r = await pool.query(`SELECT ${COLS} FROM app.monitor_themes WHERE project_id = $1 AND id = $2`, [projectId, id]);
      return r.rows[0] ? toTheme(r.rows[0]) : undefined;
    },
    async assignedIds(projectId, ids) {
      if (ids.length === 0) return new Set();
      const r = await pool.query("SELECT evidence_id FROM app.monitor_theme_members WHERE project_id = $1 AND evidence_id = ANY($2)", [projectId, ids]);
      return new Set(r.rows.map((x) => x.evidence_id as string));
    },
    async createTheme(t, ms) {
      checkCentroid(t.centroid);
      checkMembers(ms);
      const id = newMonitorThemeId();
      return tx(async (c) => {
        const days = ms.map((m) => m.day).sort();
        await c.query(
          "INSERT INTO app.monitor_themes (id, project_id, label, centroid, size, first_day, last_day, seeded_from) VALUES ($1,$2,$3,$4::vector,$5,$6,$7,$8)",
          [id, t.projectId, t.label?.slice(0, 60) ?? null, vecLiteral(t.centroid), ms.length, days[0], days[days.length - 1], t.seededFrom ?? null],
        );
        await insertMembers(c, t.projectId, id, ms);
        await refresh(c, t.projectId, id, t.centroid);
        const n = await c.query("SELECT count(*)::int AS n FROM app.monitor_theme_members WHERE project_id = $1 AND theme_id = $2", [t.projectId, id]);
        if (n.rows[0].n === 0) throw new Error("every member already belongs to a theme");
        return id;
      });
    },
    async extendTheme(projectId, themeId, ms, centroid) {
      checkCentroid(centroid);
      checkMembers(ms);
      await tx(async (c) => {
        const own = await c.query("SELECT 1 FROM app.monitor_themes WHERE project_id = $1 AND id = $2 FOR UPDATE", [projectId, themeId]);
        if (!own.rowCount) throw new Error("theme not found in this project");
        await insertMembers(c, projectId, themeId, ms);
        await refresh(c, projectId, themeId, centroid);
      });
    },
    async getMembers(projectId, themeId) {
      const r = await pool.query("SELECT evidence_id, to_char(day, 'YYYY-MM-DD') AS day, source_key, sim FROM app.monitor_theme_members WHERE project_id = $1 AND theme_id = $2 ORDER BY day, evidence_id", [projectId, themeId]);
      return r.rows.map((x) => ({ evidenceId: x.evidence_id, day: x.day, sourceKey: x.source_key, sim: Number(x.sim) }));
    },
    async setLabel(projectId, themeId, label) {
      const r = await pool.query("UPDATE app.monitor_themes SET label = $3 WHERE project_id = $1 AND id = $2", [projectId, themeId, label.slice(0, 60)]);
      if (!r.rowCount) throw new Error("theme not found in this project");
    },
  };
}

/** Evidence from these source types is themed. A company's own pages ('page') are not. */
export const THEMED_SOURCE_TYPES: readonly string[] = ["post", "review", "news"];

/** Community posts, review-site pages and news articles that have a stored vector and belong to no theme yet, oldest first. */
export function pgPendingPosts(pool: pg.Pool): (projectId: string, limit: number) => Promise<string[]> {
  return async (projectId, limit) => {
    const r = await pool.query(
      `SELECT e.id FROM app.evidence e
         JOIN app.ledger_sources s ON s.project_id = e.project_id AND s.id = e.source_id
         LEFT JOIN app.monitor_theme_members m ON m.project_id = e.project_id AND m.evidence_id = e.id
        WHERE e.project_id = $1 AND e.embedding IS NOT NULL AND m.evidence_id IS NULL AND s.source_type = ANY($2::text[])
        ORDER BY e.created_at, e.id LIMIT $3`,
      [projectId, [...THEMED_SOURCE_TYPES], Math.max(1, Math.min(limit, 1000))],
    );
    return r.rows.map((x) => x.id as string);
  };
}
