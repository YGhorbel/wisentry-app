import type { Mastra } from "@mastra/core/mastra";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import { sha256 } from "../listener/post";
import { runPageWatch, type PageWatchDeps } from "./run";

/** pageWatchRun workflow: one step, ids and counts only (Mastra traces store step input and output). `runPageWatch` is idempotent: a watch is checked at most once per 23 h and a run holds a lease. */
export const WORKFLOW = "pageWatchRun";
const Input = z.object({ projectId: z.string().min(1).max(200) });
const Result = z.object({ counts: z.record(z.string(), z.number()), created: z.array(z.string()) });

export function createPageWatchWorkflow(deps: PageWatchDeps, rec?: RunRecordDeps) {
  const run = createStep({ id: "run", inputSchema: Input, outputSchema: Result, execute: async ({ inputData }) => runPageWatch(deps, inputData.projectId) });
  return createWorkflow({ id: WORKFLOW, inputSchema: Input, outputSchema: Result, options: runRecordOptions(rec, { runKind: "page_watch", trigger: "schedule" }) }).then(run).commit();
}
export type PageWatchWorkflow = ReturnType<typeof createPageWatchWorkflow>;

/** After the Listener (06:00) and the visibility runs (07:00), before the monitor (09:00), so a change found here is an alert in the monitor run the same day. */
export const PAGE_WATCH_CRON = "0 8 * * *";
export const pageWatchScheduleIdFor = (projectId: string): string => `pagewatch-${projectId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}-${sha256(projectId).slice(0, 8)}`;

/** One persisted Mastra schedule per project, created once. Delivery is best-effort, so a skipped fire is caught up the next day. */
export async function ensurePageWatchSchedule(mastra: Mastra, projectId: string, opts: { timezone?: string } = {}): Promise<{ id: string; created: boolean }> {
  const id = pageWatchScheduleIdFor(projectId);
  if (await mastra.schedules.get(`schedule_${id}`)) return { id, created: false };
  try {
    await mastra.schedules.create({ id, workflowId: WORKFLOW, cron: PAGE_WATCH_CRON, timezone: opts.timezone ?? "UTC", inputData: { projectId } });
  } catch (e) {
    if (/already exists/i.test(e instanceof Error ? e.message : "")) return { id, created: false };
    throw e;
  }
  return { id, created: true };
}
