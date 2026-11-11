/** Sliding-window limiter, in memory. Fine for the dev-only gateway; swap for a database-backed one when real sign-in lands (D3). */
export type RateLimiter = { hit(key: string, now?: number): boolean };

export function createRateLimiter(opts: { max: number; windowMs: number }): RateLimiter {
  const hits = new Map<string, number[]>();
  return {
    hit(key, now = Date.now()) {
      const recent = (hits.get(key) ?? []).filter((t) => now - t < opts.windowMs);
      if (recent.length >= opts.max) { hits.set(key, recent); return false; }
      recent.push(now);
      hits.set(key, recent);
      if (hits.size > 5000) {
        for (const [k, v] of hits) if (v.every((t) => now - t >= opts.windowMs)) hits.delete(k);
        // Hard ceiling: if still full (many live keys), drop the oldest so memory cannot grow without bound.
        while (hits.size > 5000) hits.delete(hits.keys().next().value as string);
      }
      return true;
    },
  };
}
