import type { Mastra } from "@mastra/core/mastra";
import { logFailure } from "../brief/log";
import { ensureListenerSchedule } from "../listener/schedule";
import { ensureMonitorSchedule } from "../monitor/workflow";
import { ensureVisibilitySchedule } from "../visibility/workflow";
import type { Cadence } from "../visibility/types";

/**
 * The one place that creates a project's scheduled work: the Listener (06:00 UTC), the visibility runs (07:00) and the monitor (09:00).
 * Called when a founder accepts the terms. Each schedule is created once and never twice (Mastra's own ids are checked first); one failing does not stop the others.
 * Returns which schedules are in place, by name.
 */
export async function ensureProjectSchedules(mastra: Mastra, projectId: string, which: { listener?: boolean; monitor?: boolean; visibilityCadence?: Promise<Cadence> | Cadence }): Promise<Record<string, boolean>> {
  const out: Record<string, boolean> = {};
  const attempt = async (name: string, fn: () => Promise<unknown>) => { try { await fn(); out[name] = true; } catch (e) { logFailure(`schedules.${name}`, e); out[name] = false; } };
  if (which.listener) await attempt("listener", () => ensureListenerSchedule(mastra, projectId));
  if (which.visibilityCadence) await attempt("visibility", async () => ensureVisibilitySchedule(mastra, projectId, await which.visibilityCadence!));
  if (which.monitor) await attempt("monitor", () => ensureMonitorSchedule(mastra, projectId));
  return out;
}
