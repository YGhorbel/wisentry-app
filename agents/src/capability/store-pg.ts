import type pg from "pg";
import { CROSS_PROJECT_MIN, DayRange, MinProjects, MissInputSchema, MissProjectId, PruneMisses, type MissBucket, type MissRow } from "./schema";
import type { CapabilityMissStore } from "./store";

const ORDER = `day, widget_group COLLATE "C", closest_widget_id COLLATE "C", reason COLLATE "C"`;
const toRow = (x: any): MissRow => ({ widgetGroup: x.widget_group, closestWidgetId: x.closest_widget_id, reason: x.reason, day: x.day, n: Number(x.n) });

/** The capability-miss counter on app.capability_misses (0049). Ids, enums, a UTC day and a count; `day::text` keeps the day a string. */
export function createPgCapabilityMissStore(pool: pg.Pool): CapabilityMissStore {
  return {
    async record(projectId, m, now) {
      const p = MissProjectId.parse(projectId);
      const x = MissInputSchema.parse(m);
      await pool.query(
        `INSERT INTO app.capability_misses (project_id, day, widget_group, closest_widget_id, reason, n)
         VALUES ($1, (($2::timestamptz) AT TIME ZONE 'UTC')::date, $3, $4, $5, 1)
         ON CONFLICT (project_id, day, widget_group, closest_widget_id, reason) DO UPDATE SET n = app.capability_misses.n + 1`,
        [p, now, x.widgetGroup, x.closestWidgetId, x.reason]);
    },
    async forProject(projectId, range) {
      const p = MissProjectId.parse(projectId);
      const r = DayRange.parse(range);
      const q = await pool.query(
        `SELECT day::text AS day, widget_group, closest_widget_id, reason, n FROM app.capability_misses
         WHERE project_id = $1 AND day BETWEEN $2::date AND $3::date ORDER BY ${ORDER}`, [p, r.from, r.to]);
      return q.rows.map(toRow);
    },
    async crossProject(range, minProjects = CROSS_PROJECT_MIN) {
      const r = DayRange.parse(range);
      const min = Math.max(MinProjects.parse(minProjects), CROSS_PROJECT_MIN);
      const q = await pool.query(
        `SELECT day::text AS day, widget_group, closest_widget_id, reason, sum(n) AS n, count(DISTINCT project_id) AS projects FROM app.capability_misses
         WHERE day BETWEEN $1::date AND $2::date GROUP BY day, widget_group, closest_widget_id, reason
         HAVING count(DISTINCT project_id) >= $3 ORDER BY ${ORDER}`, [r.from, r.to, min]);
      return q.rows.map((x): MissBucket => ({ ...toRow(x), projects: Number(x.projects) }));
    },
    async pruneBefore(input) {
      const o = PruneMisses.parse(input);
      // One batch, matched on the primary key, like pruneSteps (harness/store-pg.ts). The day index keeps the age scan cheap.
      const q = await pool.query(
        `DELETE FROM app.capability_misses c USING (
           SELECT project_id, day, widget_group, closest_widget_id, reason FROM app.capability_misses
           WHERE day < (($1::timestamptz) AT TIME ZONE 'UTC')::date LIMIT $2) d
         WHERE c.project_id = d.project_id AND c.day = d.day AND c.widget_group = d.widget_group AND c.closest_widget_id = d.closest_widget_id AND c.reason = d.reason`,
        [o.before, o.limit]);
      return q.rowCount ?? 0;
    },
  };
}
