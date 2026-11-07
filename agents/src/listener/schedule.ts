import type { Mastra } from "@mastra/core/mastra";
import { sha256 } from "./post";

/**
 * P15: one persisted Mastra schedule per project, created once. Mastra's delivery is best-effort (a fire can be skipped, a retry can
 * publish twice), so the workflow itself is idempotent: the run key is project + queries + window length + hour bucket, and a skipped
 * fire widens the next window. This helper only makes "ensure the schedule exists" safe to call twice.
 */
/** Readable slug plus a short hash of the exact project id, so "Acme.Co" and "acme-co" (or two long ids with one prefix) never share a schedule. */
export const scheduleIdFor = (projectId: string): string => `listener-${projectId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}-${sha256(projectId).slice(0, 8)}`;

export async function ensureListenerSchedule(mastra: Mastra, projectId: string, opts: { cron?: string; timezone?: string } = {}): Promise<{ id: string; created: boolean }> {
  const id = scheduleIdFor(projectId);
  // Workflow schedule ids are normalised to schedule_<slug> and, unlike agent ids, bare ids are not resolved on get().
  const existing = await mastra.schedules.get(`schedule_${id}`);
  if (existing) return { id, created: false };
  try {
    await mastra.schedules.create({ id, workflowId: "listenerRun", cron: opts.cron ?? "0 6 * * *", timezone: opts.timezone ?? "UTC", inputData: { projectId } });
  } catch (e) {
    if (/already exists/i.test(e instanceof Error ? e.message : "")) return { id, created: false }; // a concurrent call won the race
    throw e;
  }
  return { id, created: true };
}
