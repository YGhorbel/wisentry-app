import { countsAsOwner, isInternalOwnerDefault, type MemoryOwnerOptions } from "../inbox/store";
import { INTERNAL_PROJECT_PREFIX, InternalProjectPrefix, isInternalProject } from "./internal-owner";
import { CROSS_PROJECT_MIN, DayRange, MinOwners, MissInputSchema, MissProjectId, PruneMisses, utcDay, type MissBucket, type MissRow } from "./schema";
import { bucketKey, byBucket, type CapabilityMissStore } from "./store";

/**
 * In-memory capability-miss store: tests and runs without a pool. Same contract as the pg store (tests/capability-misses-contract.ts).
 * `ownerOf` stands in for app.projects; without it no project has an owner, so crossProject returns nothing. crossProject also skips
 * projects under `internalProjectPrefix` (Q2, internal-owner.ts; default `pgtest-`); their rows are still recorded.
 */
export function createMemoryCapabilityMissStore(opts: MemoryOwnerOptions & { internalProjectPrefix?: string } = {}): CapabilityMissStore {
  const ownerOf = opts.ownerOf ?? (() => null);
  const isInternal = opts.isInternalOwner ?? isInternalOwnerDefault;
  const prefix = InternalProjectPrefix.parse(opts.internalProjectPrefix ?? INTERNAL_PROJECT_PREFIX);
  const rows = new Map<string, MissRow & { projectId: string }>();
  const inRange = (day: string, r: DayRange) => day >= r.from && day <= r.to;
  return {
    async record(projectId, m, now) {
      const p = MissProjectId.parse(projectId);
      const miss = MissInputSchema.parse(m);
      const row = { ...miss, day: utcDay(now) };
      const key = `${p}|${bucketKey(row)}`;
      const had = rows.get(key);
      rows.set(key, { ...row, projectId: p, n: (had?.n ?? 0) + 1 });
    },
    async forProject(projectId, range) {
      const p = MissProjectId.parse(projectId);
      const r = DayRange.parse(range);
      return [...rows.values()].filter((x) => x.projectId === p && inRange(x.day, r))
        .map(({ widgetGroup, closestWidgetId, reason, day, n }) => ({ widgetGroup, closestWidgetId, reason, day, n })).sort(byBucket);
    },
    async crossProject(range, minOwners = CROSS_PROJECT_MIN) {
      const r = DayRange.parse(range);
      const min = Math.max(MinOwners.parse(minOwners), CROSS_PROJECT_MIN);
      const buckets = new Map<string, MissBucket & { seen: Set<string> }>();
      for (const x of rows.values()) {
        if (!inRange(x.day, r) || isInternalProject(x.projectId, prefix)) continue;
        const owner = ownerOf(x.projectId);
        if (!countsAsOwner(owner, isInternal)) continue;
        const k = bucketKey(x);
        const b = buckets.get(k) ?? { widgetGroup: x.widgetGroup, closestWidgetId: x.closestWidgetId, reason: x.reason, day: x.day, n: 0, owners: 0, seen: new Set<string>() };
        b.n += x.n; b.seen.add(owner); b.owners = b.seen.size;
        buckets.set(k, b);
      }
      return [...buckets.values()].filter((b) => b.owners >= min).map(({ seen: _seen, ...b }) => b).sort(byBucket);
    },
    async pruneBefore(input) {
      const o = PruneMisses.parse(input);
      const cut = utcDay(o.before);
      let n = 0;
      for (const [k, x] of rows) {
        if (n >= o.limit) break;
        if (x.day < cut) { rows.delete(k); n++; }
      }
      return n;
    },
  };
}
