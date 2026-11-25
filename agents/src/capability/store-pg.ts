import type pg from "pg";
import { countsAsOwner, isInternalOwnerDefault, type IsInternalOwner } from "../inbox/store";
import { INTERNAL_PROJECT_PREFIX, InternalProjectPrefix } from "./internal-owner";
import { CROSS_PROJECT_MIN, DayRange, MinOwners, MissInputSchema, MissProjectId, PruneMisses, type MissBucket, type MissRow } from "./schema";
import type { CapabilityMissStore } from "./store";

const ORDER = `day, widget_group COLLATE "C", closest_widget_id COLLATE "C", reason COLLATE "C"`;
const toRow = (x: any): MissRow => ({ widgetGroup: x.widget_group, closestWidgetId: x.closest_widget_id, reason: x.reason, day: x.day, n: Number(x.n) });

/**
 * Rows in the day range of projects that have an owner (the inner join on app.projects drops a project with no row: dev, smoke) and
 * whose id does not start with the internal project prefix $3 (Q2, internal-owner.ts).
 */
const OWNED_IN_RANGE = `FROM app.capability_misses c JOIN app.projects p ON p.id = c.project_id
  WHERE c.day BETWEEN $1::date AND $2::date AND NOT starts_with(c.project_id, $3::text)`;

/**
 * The capability-miss counter on app.capability_misses (0049). Ids, enums, a UTC day and a count; `day::text` keeps the day a string.
 * crossProject leaves out internal owners (`isInternalOwner`) and projects under `internalProjectPrefix` (default `pgtest-`); their
 * rows are still recorded and still show in forProject.
 */
export function createPgCapabilityMissStore(pool: pg.Pool, opts: { isInternalOwner?: IsInternalOwner; internalProjectPrefix?: string } = {}): CapabilityMissStore {
  const isInternal = opts.isInternalOwner ?? isInternalOwnerDefault;
  const prefix = InternalProjectPrefix.parse(opts.internalProjectPrefix ?? INTERNAL_PROJECT_PREFIX);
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
    async crossProject(range, minOwners = CROSS_PROJECT_MIN) {
      const r = DayRange.parse(range);
      const min = Math.max(MinOwners.parse(minOwners), CROSS_PROJECT_MIN);
      // The internal-owner rule is code, so the counted owners are found first (as in inbox/store.ts setOutcomeForBucket); the
      // threshold is then applied again in SQL over those owners only, so their rows alone make up `n` and the count.
      const found = await pool.query(`SELECT DISTINCT p.owner_user_id AS owner ${OWNED_IN_RANGE}`, [r.from, r.to, prefix]);
      const owners = found.rows.map((x) => x.owner as string | null).filter((o) => countsAsOwner(o, isInternal));
      if (owners.length < min) return [];
      const q = await pool.query(
        `SELECT c.day::text AS day, c.widget_group, c.closest_widget_id, c.reason, sum(c.n) AS n, count(DISTINCT p.owner_user_id) AS owners
         ${OWNED_IN_RANGE} AND p.owner_user_id = ANY($4::text[]) GROUP BY c.day, c.widget_group, c.closest_widget_id, c.reason
         HAVING count(DISTINCT p.owner_user_id) >= $5 ORDER BY ${ORDER}`, [r.from, r.to, prefix, owners, min]);
      return q.rows.map((x): MissBucket => ({ ...toRow(x), owners: Number(x.owners) }));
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
