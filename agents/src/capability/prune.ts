import { CAPABILITY_MISSES_RETENTION_DAYS } from "./schema";
import type { CapabilityMissStore } from "./store";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * The 90-day sweep for app.capability_misses, in the shape startSweeper takes (privacy/retention.ts), like runStepsPrunable.
 * Mastra's retention only prunes its own domains, so this app table has its own pass. Deletes in batches up to `maxRows`; counts only.
 */
export function capabilityMissesPrunable(store: Pick<CapabilityMissStore, "pruneBefore">, clock: () => Date = () => new Date(), days = CAPABILITY_MISSES_RETENTION_DAYS, batch = 5000) {
  return {
    async prune(p: { maxRows?: number; pauseMs?: number } = {}) {
      const max = p.maxRows ?? Number.MAX_SAFE_INTEGER;
      const before = new Date(clock().getTime() - days * 86_400_000);
      let deleted = 0, done = false;
      while (deleted < max) {
        const limit = Math.min(batch, max - deleted);
        const n = await store.pruneBefore({ before, limit });
        deleted += n;
        if (n < limit) { done = true; break; }
        if (p.pauseMs) await sleep(p.pauseMs);
      }
      return [{ domain: "app", table: "capability_misses", deleted, done }];
    },
  };
}
