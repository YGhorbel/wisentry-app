import type { Mastra } from "@mastra/core/mastra";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import { EmbedStatusSchema } from "../ledger/embed";
import { sha256 } from "../listener/post";
import { runMonitor, WORKFLOW, type MonitorDeps } from "./run";

/** monitorRun workflow: one step, ids and counts only (Mastra traces store step input and output). The run itself is idempotent per project and day. */
const Input = z.object({ projectId: z.string().min(1).max(200), trigger: z.enum(["schedule", "manual"]).default("schedule") });
const Result = z.object({
  runId: z.string().optional(),
  status: z.enum(["done", "failed", "duplicate", "locked", "capped", "refused"]),
  stopReason: z.string().optional(),
  counts: z.record(z.string(), z.number()),
  costUsd: z.number().nullable(),
  embeddings: EmbedStatusSchema,
});

export function createMonitorWorkflow(deps: MonitorDeps, rec?: RunRecordDeps) {
  const run = createStep({ id: "run", inputSchema: Input, outputSchema: Result, execute: async ({ inputData, runId }) => runMonitor(deps, { ...inputData, wfRunId: runId }) }); // H18: the run id tags its spend
  return createWorkflow({ id: WORKFLOW, inputSchema: Input, outputSchema: Result, options: runRecordOptions(rec, { runKind: "monitor", trigger: "schedule" }) }).then(run).commit();
}
export type MonitorWorkflow = ReturnType<typeof createMonitorWorkflow>;

/** After the Listener (06:00) and the visibility runs (07:00), so the monitor reads what they stored. */
export const MONITOR_CRON = "0 9 * * *";
export const monitorScheduleIdFor = (projectId: string): string => `monitor-${projectId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}-${sha256(projectId).slice(0, 8)}`;

/** One persisted Mastra schedule per project, created once. Delivery is best-effort (a fire can be skipped or published twice), so the run is idempotent per day and a missed day is caught up by the next one. */
export async function ensureMonitorSchedule(mastra: Mastra, projectId: string, opts: { timezone?: string } = {}): Promise<{ id: string; created: boolean }> {
  const id = monitorScheduleIdFor(projectId);
  if (await mastra.schedules.get(`schedule_${id}`)) return { id, created: false };
  try {
    await mastra.schedules.create({ id, workflowId: WORKFLOW, cron: MONITOR_CRON, timezone: opts.timezone ?? "UTC", inputData: { projectId, trigger: "schedule" } });
  } catch (e) {
    if (/already exists/i.test(e instanceof Error ? e.message : "")) return { id, created: false };
    throw e;
  }
  return { id, created: true };
}
