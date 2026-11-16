/**
 * Step J: the bars that decide when a theme or a number has "moved". Set on 2026-11-16 by the founder, BEFORE any run, and provisional:
 * they have not been measured on real data over time (no live source yet). Re-measure on the first real weeks and change them here, once,
 * with the reason. Never tune them against replay noise. Every bar can be overridden by an environment variable of the same name in capitals.
 */
export const THRESHOLDS = {
  /** A theme is recurring when it shows on at least this many distinct days, from at least this many independent sources, inside the window. */
  recurringDays: 3,
  recurringSources: 3,
  recurringWindowDays: 14,
  /** Growth: the last 7 days against the 7 before. Needs at least `growthMinItems` items in the last 14 days (fewer is a small sample). */
  growthFactor: 2,
  growthMinDelta: 5,
  growthMinItems: 8,
  /** One source giving more than this share of the window's items means the theme is one voice, not a pattern. */
  concentratedShare: 0.5,
  /** Visibility: the brand's 7-day visibility must fall by this many points, with this many answers in each of the two 7-day windows. */
  visibilityDropPoints: 10,
  visibilityMinAnswers: 20,
  /** A tracked competitor that had no mentions in the previous 7 days and now has at least this many, over at least this many prompts. */
  competitorMinMentions: 3,
  competitorMinPrompts: 2,
  /** The same (subject, rule) does not alert again inside this many days; at most this many alerts go to the inbox in one run. */
  cooldownDays: 14,
  maxInboxPerRun: 3,
} as const;
export type Thresholds = { -readonly [K in keyof typeof THRESHOLDS]: number };

export function thresholdsFromEnv(env: Record<string, string | undefined> = process.env): Thresholds {
  const out: Thresholds = { ...THRESHOLDS };
  for (const k of Object.keys(THRESHOLDS) as Array<keyof Thresholds>) {
    const name = `MONITOR_${k.replace(/[A-Z]/g, (c) => `_${c}`).toUpperCase()}`;
    const raw = env[name]?.trim();
    const n = Number(raw);
    if (raw && Number.isFinite(n) && n > 0) out[k] = n;
  }
  return out;
}
