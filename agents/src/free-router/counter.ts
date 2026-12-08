/**
 * Daily request counter for the free router. One count per provider per UTC day (the day key is YYYY-MM-DD, as in spend/store.ts).
 * `take` checks and counts in one step, so two calls in flight cannot both take the last request under a cap.
 * The in-memory counter is per process and resets on restart; a shared Postgres counter is an open item (it needs a migration).
 */
export interface FreeUsageCounter {
  /** Counts one request and returns true, or returns false without counting when the cap is reached or the provider is spent for the day. */
  take(provider: string, day: string, cap: number | undefined): Promise<boolean>;
  /** Marks the provider spent for the rest of the day (it answered with a quota error). */
  exhaust(provider: string, day: string): Promise<void>;
  /** Requests counted so far today. */
  count(provider: string, day: string): Promise<number>;
}

export const dayOf = (d: Date): string => d.toISOString().slice(0, 10);

export function createMemoryUsageCounter(): FreeUsageCounter {
  const counts = new Map<string, number>();
  const spent = new Set<string>();
  const key = (provider: string, day: string) => `${day}|${provider}`;
  return {
    async take(provider, day, cap) {
      const k = key(provider, day);
      if (spent.has(k)) return false;
      const n = counts.get(k) ?? 0;
      if (cap !== undefined && n >= cap) return false;
      counts.set(k, n + 1);
      return true;
    },
    async exhaust(provider, day) {
      spent.add(key(provider, day));
    },
    async count(provider, day) {
      return counts.get(key(provider, day)) ?? 0;
    },
  };
}
