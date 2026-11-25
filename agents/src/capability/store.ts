import type { DayRange, MissBucket, MissInput, MissRow } from "./schema";

/**
 * The capability-miss counter (founder chat step 3). Every method validates its input with zod; rows come back ordered by day, group,
 * widget id and reason. Implementations: `store-memory.ts` (tests, no pool) and `store-pg.ts` (app.capability_misses).
 */
export interface CapabilityMissStore {
  /** Upsert n = n + 1 on the UTC day of `now`. */
  record(projectId: string, m: MissInput, now: Date): Promise<void>;
  /** This project's rows in the inclusive day range. */
  forProject(projectId: string, range: DayRange): Promise<MissRow[]>;
  /**
   * Buckets summed over the projects of counted owners (inbox/store.ts countsAsOwner: an owner, not internal), kept only when they
   * have at least max(minOwners, CROSS_PROJECT_MIN) distinct owners: never below 5. Rows of other projects are left out of `n` too.
   */
  crossProject(range: DayRange, minOwners?: number): Promise<MissBucket[]>;
  /** Deletes at most `limit` rows whose day is before the UTC day of `before`. Returns the count. */
  pruneBefore(p: { before: Date; limit: number }): Promise<number>;
}

export const bucketKey = (m: MissInput & { day: string }) => `${m.day}|${m.widgetGroup}|${m.closestWidgetId}|${m.reason}`;

/** Day, group, widget id, reason, field by field: the order both stores return. Plain code-unit order, the same as Postgres `COLLATE "C"`. */
export const byBucket = (a: MissInput & { day: string }, b: MissInput & { day: string }) => {
  for (const k of ["day", "widgetGroup", "closestWidgetId", "reason"] as const) if (a[k] !== b[k]) return a[k] < b[k] ? -1 : 1;
  return 0;
};
