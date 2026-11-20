import type { Mastra } from "@mastra/core/mastra";
import { logFailure } from "../brief/log";
import { ensureListenerSchedule } from "../listener/schedule";
import { ensureMonitorSchedule } from "../monitor/workflow";
import { ensurePageWatchSchedule } from "../pagewatch/workflow";
import { ensureBingPullSchedule, ensureGscPullSchedule, ensureSeoCrawlSchedule } from "../seo/workflow";
import { ensureVisibilitySchedule } from "../visibility/workflow";
import type { Cadence } from "../visibility/types";

/**
 * The one place that creates a project's scheduled work: the Listener (06:00 UTC), the visibility runs (07:00), page watch (08:00) and the monitor (09:00).
 * Page watch is asked for only where the monitor is on: with the monitor off, page_change events are stored but raise no alerts (eventCandidates runs inside the monitor), so a daily check would fetch pages for nothing.
 * Called when a founder accepts the terms. Each schedule is created once and never twice (Mastra's own ids are checked first); one failing does not stop the others.
 * Returns which schedules are in place, by name.
 */
export async function ensureProjectSchedules(mastra: Mastra, projectId: string, which: { listener?: boolean; monitor?: boolean; pageWatch?: boolean; seoCrawl?: boolean; gscPull?: boolean; bingPull?: boolean; visibilityCadence?: Promise<Cadence> | Cadence }): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  const attempt = async (name: string, fn: () => Promise<unknown>) => { try { await fn(); out[name] = true; } catch (e) { logFailure(`schedules.${name}`, e); out[name] = false; } };
  if (which.listener) await attempt("listener", () => ensureListenerSchedule(mastra, projectId));
  if (which.visibilityCadence) await attempt("visibility", async () => ensureVisibilitySchedule(mastra, projectId, await which.visibilityCadence!));
  if (which.pageWatch) await attempt("page_watch", () => ensurePageWatchSchedule(mastra, projectId));
  if (which.monitor) await attempt("monitor", () => ensureMonitorSchedule(mastra, projectId));
  if (which.seoCrawl) await attempt("seo_crawl", () => ensureSeoCrawlSchedule(mastra, projectId));
  if (which.gscPull) await attempt("gsc_pull", () => ensureGscPullSchedule(mastra, projectId));
  if (which.bingPull) await attempt("bing_pull", () => ensureBingPullSchedule(mastra, projectId));
  return out;
}
