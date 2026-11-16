import type { Thresholds } from "./thresholds";

/**
 * Step J-b: trend rules for one theme, written as code. Pure: they read per-day counts and return a verdict with the numbers behind it.
 * Recurrence is counted in distinct days and independent sources (P9), never raw posts: ten posts in one thread on one day are one day, one source.
 */
export type Observation = { day: string; items: number; sources: number; sourceCounts: Record<string, number> };
export type ThemeFlag = "small_sample" | "concentrated";
export type ThemeVerdict = {
  recurring: boolean; growing: boolean; flags: ThemeFlag[];
  numbers: { items14: number; days: number; sources: number; topShare: number; items7: number; prev7: number };
};

const DAY_MS = 86_400_000;
const dayMs = (d: string): number => Date.parse(`${d}T00:00:00Z`);
/** Whole days from `a` to `b` (b later is positive). */
export const daysBetween = (a: string, b: string): number => Math.round((dayMs(b) - dayMs(a)) / DAY_MS);

export function evaluateTheme(obs: Observation[], today: string, t: Pick<Thresholds, "recurringDays" | "recurringSources" | "recurringWindowDays" | "growthFactor" | "growthMinDelta" | "growthMinItems" | "concentratedShare">): ThemeVerdict {
  const win = obs.filter((o) => { const age = daysBetween(o.day, today); return age >= 0 && age < t.recurringWindowDays; });
  const sum = (xs: Observation[]) => xs.reduce((n, o) => n + o.items, 0);
  const items14 = sum(win);
  const last7 = win.filter((o) => daysBetween(o.day, today) < 7);
  const prev7 = win.filter((o) => daysBetween(o.day, today) >= 7);
  const perSource = new Map<string, number>();
  for (const o of win) for (const [k, n] of Object.entries(o.sourceCounts)) perSource.set(k, (perSource.get(k) ?? 0) + n);
  const top = Math.max(0, ...perSource.values());
  const topShare = items14 > 0 ? top / items14 : 0;
  const days = new Set(win.map((o) => o.day)).size;
  const sources = perSource.size;

  const flags: ThemeFlag[] = [];
  if (items14 < t.growthMinItems) flags.push("small_sample");
  if (topShare > t.concentratedShare) flags.push("concentrated");
  const concentrated = flags.includes("concentrated");
  const items7 = sum(last7), before = sum(prev7);
  return {
    recurring: !concentrated && days >= t.recurringDays && sources >= t.recurringSources,
    growing: !concentrated && !flags.includes("small_sample") && items7 >= before * t.growthFactor && items7 - before >= t.growthMinDelta,
    flags,
    numbers: { items14, days, sources, topShare: Math.round(topShare * 1000) / 1000, items7, prev7: before },
  };
}
