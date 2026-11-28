import type { Mastra } from "@mastra/core/mastra";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import { sha256 } from "../listener/post";
import { WORKFLOW, askJobs, prepareRun, settleRun, type RunResult, type RunState, type VisRunDeps } from "./run";
import type { Cadence } from "./types";

/**
 * visibilityRun workflow. Steps pass ids and counts only: Mastra traces store step input and output, and answer text must not land there.
 * Run state lives in the closure, keyed by run id; a crash leaves the run "running" until the stale window passes, then the next fire resumes it.
 */
const Input = z.object({ projectId: z.string().min(1).max(200), trigger: z.enum(["schedule", "manual"]).default("schedule") });
const Result = z.object({
  runId: z.string().optional(),
  status: z.enum(["duplicate", "locked", "capped", "done", "failed", "cancelled"]),
  stopReason: z.string().optional(),
  counts: z.record(z.string(), z.number()),
  costUsd: z.number().nullable(),
  quoteUsd: z.number(),
});
const Mid = z.object({ projectId: z.string(), runId: z.string(), skip: z.boolean(), skipResult: Result.optional() });

export function createVisibilityWorkflow(deps: VisRunDeps, rec?: RunRecordDeps) {
  const states = new Map<string, RunState>();
  const get = (runId: string): RunState => {
    const s = states.get(runId);
    if (!s) throw new Error("run state missing (restart during a run?)");
    return s;
  };
  const claim = createStep({
    id: "claim", inputSchema: Input, outputSchema: Mid,
    execute: async ({ inputData, runId }) => {
      const p = await prepareRun(deps, { projectId: inputData.projectId, trigger: inputData.trigger, wfRunId: runId }); // H18: the run id tags its spend
      if (p.kind === "skip") return { projectId: inputData.projectId, runId: p.result.runId ?? "-", skip: true, skipResult: p.result };
      states.set(p.state.runId, p.state);
      return { projectId: inputData.projectId, runId: p.state.runId, skip: false };
    },
  });
  const ask = createStep({
    id: "ask", inputSchema: Mid, outputSchema: Mid,
    execute: async ({ inputData }) => {
      if (inputData.skip) return inputData;
      await askJobs(deps, get(inputData.runId));
      return inputData;
    },
  });
  const settle = createStep({
    id: "settle", inputSchema: Mid, outputSchema: Result,
    execute: async ({ inputData }) => {
      if (inputData.skip && inputData.skipResult) return inputData.skipResult;
      try { return await settleRun(deps, get(inputData.runId)); } finally { states.delete(inputData.runId); }
    },
  });
  return createWorkflow({ id: WORKFLOW, inputSchema: Input, outputSchema: Result, options: runRecordOptions(rec, { runKind: "visibility", trigger: "schedule" }) }).then(claim).then(ask).then(settle).commit();
}
export type VisibilityWorkflow = ReturnType<typeof createVisibilityWorkflow>;

/** Readable slug plus a short hash of the exact project id, so two projects never share a schedule. */
export const visScheduleIdFor = (projectId: string): string => `visibility-${projectId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60)}-${sha256(projectId).slice(0, 8)}`;
export const CRON: Record<Cadence, string> = { daily: "0 7 * * *", weekly: "0 7 * * 1" };

/** One persisted Mastra schedule per project. Mastra's delivery is best-effort (a fire can be skipped or published twice), so the run itself is idempotent. */
export async function ensureVisibilitySchedule(mastra: Mastra, projectId: string, cadence: Cadence, opts: { timezone?: string } = {}): Promise<{ id: string; created: boolean }> {
  const id = visScheduleIdFor(projectId);
  if (await mastra.schedules.get(`schedule_${id}`)) return { id, created: false };
  try {
    await mastra.schedules.create({ id, workflowId: WORKFLOW, cron: CRON[cadence], timezone: opts.timezone ?? "UTC", inputData: { projectId, trigger: "schedule" } });
  } catch (e) {
    if (/already exists/i.test(e instanceof Error ? e.message : "")) return { id, created: false };
    throw e;
  }
  return { id, created: true };
}
export type { RunResult };
