import { ABANDON_STOP_REASON, DEFAULT_SWEEP_EVERY_MS } from "../harness/abandon";
import type { SpendStore } from "../spend/store";
import type { ReportStore } from "./store";

/**
 * H18: the stale-report sweep. A report whose process died stays `running` in app.reports, even when its reportRun row in app.runs is swept
 * by H19 (or was never written). This pass ends every `running` report with no progress (start or last section save) for `afterMs` as
 * `failed`, with the H19 reason as its gap, and frees the spend hold keyed by the report id. It assumes a live report saves a section well
 * inside the threshold (30 minutes by default, RUN_ABANDON_AFTER_MINUTES); a slow one that is swept gets its late finish refused, which
 * runReport already catches. Logs carry counts only: no report ids, project ids, emails or text.
 */
const DEFAULT_BATCH = 100;
const MAX_BATCHES_PER_PASS = 10;

export type StaleReportDeps = {
  reports: Pick<ReportStore, "closeStale">;
  /** Only `release` is used. The report run holds under the report id (report/workflow.ts). */
  spend?: Pick<SpendStore, "release">;
  clock: () => Date;
  afterMs: number;
  batch?: number;
};
export type StaleReportCounts = { closed: number; releaseFailed: number };

/** One pass, batch by batch (at most 10). A failed release is counted, never thrown. */
export async function sweepStaleReports(d: StaleReportDeps): Promise<StaleReportCounts> {
  const batch = d.batch ?? DEFAULT_BATCH;
  const counts: StaleReportCounts = { closed: 0, releaseFailed: 0 };
  for (let i = 0; i < MAX_BATCHES_PER_PASS; i++) {
    const now = d.clock();
    const done = await d.reports.closeStale({ before: new Date(now.getTime() - d.afterMs), now, reason: ABANDON_STOP_REASON, limit: batch });
    counts.closed += done.length;
    for (const r of done) {
      try { await d.spend?.release(r.reportId); } catch { counts.releaseFailed++; }
    }
    if (done.length < batch) break;
  }
  return counts;
}

/** Sweeps once at boot, then every `everyMs`; a pass still running is not doubled; the timer is unref'd. Returns a stop function. */
export function startStaleReportSweeper(d: StaleReportDeps, o: { everyMs?: number; log?: (line: string) => void } = {}): () => void {
  const log = o.log ?? console.info;
  let busy = false;
  const pass = async () => {
    if (busy) return;
    busy = true;
    try { log(JSON.stringify({ event: "report_stale_sweep", ...(await sweepStaleReports(d)) })); }
    catch { log(JSON.stringify({ event: "report_stale_sweep", failed: true })); } // the error text may hold connection details, so it is not logged
    finally { busy = false; }
  };
  void pass();
  const t = setInterval(() => void pass(), o.everyMs ?? DEFAULT_SWEEP_EVERY_MS);
  t.unref?.();
  return () => clearInterval(t);
}
