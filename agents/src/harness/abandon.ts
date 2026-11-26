import { z } from "zod";
import type { SpendStore } from "../spend/store";
import type { RunSweepStore } from "./store";

/**
 * H19: the abandon sweep. When a run's process dies, its app.runs row stays `running` and blocks the project delete (privacy/delete.ts). The sweep
 * marks every `running` row with no progress for `afterMs` as `abandoned`, with an end time and this stop reason, and frees its spend hold.
 * Suspended runs wait for the founder and are never swept. The write is one conditional UPDATE per batch (store-pg.ts), so it is idempotent and
 * safe with two servers sweeping at once. Logs carry counts only: no run ids, project ids, emails or text.
 */
export const ABANDON_STOP_REASON = "abandoned_no_heartbeat";
export const DEFAULT_ABANDON_AFTER_MINUTES = 30;
export const DEFAULT_SWEEP_EVERY_MS = 5 * 60_000;
const DEFAULT_BATCH = 100;
const MAX_BATCHES_PER_PASS = 10;

const Minutes = z.string().regex(/^\d+$/).transform(Number).pipe(z.number().int().min(5).max(1440));

/** The threshold from RUN_ABANDON_AFTER_MINUTES (whole minutes, 5 to 1440, default 30). A bad value stops boot; the message never repeats it. */
export function abandonAfterMsFromEnv(env: Record<string, string | undefined>): number {
  const raw = env.RUN_ABANDON_AFTER_MINUTES?.trim();
  if (!raw) return DEFAULT_ABANDON_AFTER_MINUTES * 60_000;
  const m = Minutes.safeParse(raw);
  if (!m.success) throw new Error("RUN_ABANDON_AFTER_MINUTES must be a whole number of minutes from 5 to 1440");
  return m.data * 60_000;
}

export type AbandonDeps = {
  runs: RunSweepStore;
  /** Only `release` is used. Holds are keyed by the run id or the module run id; a hold under neither still expires on its TTL. */
  spend?: Pick<SpendStore, "release">;
  clock: () => Date;
  afterMs: number;
  batch?: number;
};
export type SweepCounts = { abandoned: number; releaseFailed: number };

/** One pass: abandons stale runs batch by batch (at most 10 batches) and releases their holds. A failed release is counted, never thrown. */
export async function sweepAbandoned(d: AbandonDeps): Promise<SweepCounts> {
  const batch = d.batch ?? DEFAULT_BATCH;
  const counts: SweepCounts = { abandoned: 0, releaseFailed: 0 };
  for (let i = 0; i < MAX_BATCHES_PER_PASS; i++) {
    const now = d.clock();
    const done = await d.runs.abandonStale({ before: new Date(now.getTime() - d.afterMs), now, stopReason: ABANDON_STOP_REASON, limit: batch });
    counts.abandoned += done.length;
    for (const r of done) {
      for (const id of new Set([r.runId, r.moduleRunId].filter((x): x is string => !!x))) {
        try { await d.spend?.release(id); } catch { counts.releaseFailed++; }
      }
    }
    if (done.length < batch) break;
  }
  return counts;
}

/**
 * Sweeps once at boot, then every `everyMs`. A pass that is still running when the next is due is not doubled. Timers are unref'd so they never
 * hold the process open. Returns a stop function.
 */
export function startAbandonSweeper(d: AbandonDeps, o: { everyMs?: number; log?: (line: string) => void } = {}): () => void {
  const log = o.log ?? console.info;
  let busy = false;
  const pass = async () => {
    if (busy) return;
    busy = true;
    try { log(JSON.stringify({ event: "run_abandon_sweep", ...(await sweepAbandoned(d)) })); }
    catch { log(JSON.stringify({ event: "run_abandon_sweep", failed: true })); } // the error text may hold connection details, so it is not logged
    finally { busy = false; }
  };
  void pass();
  const t = setInterval(() => void pass(), o.everyMs ?? DEFAULT_SWEEP_EVERY_MS);
  t.unref?.();
  return () => clearInterval(t);
}
