import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import { EmbedStatusSchema, embedStatusOf } from "../ledger/embed";
import { finishRun, prepareRun, runClassify, runCollect } from "./run";
import type { ListenerDeps, RunState } from "./state";

/**
 * Listener workflow (D04). Steps pass ids and numbers only: Mastra traces store step input and output, and post text must not land there.
 * The run state (budget, counts) lives in the closure, keyed by run id; a crash leaves the run `running` until its lease expires, and the next fire resumes it.
 */
const Input = z.object({ projectId: z.string().min(1).max(200) });
const Mid = z.object({ projectId: z.string(), runId: z.string(), skip: z.boolean(), skipStatus: z.enum(["duplicate", "capped"]).optional() });
const Result = z.object({
  runId: z.string(),
  status: z.enum(["duplicate", "capped", "lost", "done", "cancelled", "failed"]),
  stopReason: z.string().optional(),
  counts: z.record(z.string(), z.number()),
  calls: z.number(), inputTokens: z.number(), outputTokens: z.number(), costUsd: z.number().nullable(),
  /** A5: whether new posts were embedded, and why not. */
  embeddings: EmbedStatusSchema,
});
export type ListenerRunResult = z.infer<typeof Result>;

export function createListenerWorkflow(deps: ListenerDeps, rec?: RunRecordDeps) {
  const states = new Map<string, RunState>();
  const get = (runId: string): RunState => {
    const s = states.get(runId);
    if (!s) throw new Error("run state missing (restart during a run?)");
    return s;
  };

  const claim = createStep({
    id: "claim", inputSchema: Input, outputSchema: Mid,
    execute: async ({ inputData, runId }) => {
      const p = await prepareRun(deps, inputData.projectId, runId); // H18: the Mastra run id tags the run's spend
      if (p.kind === "duplicate") return { projectId: inputData.projectId, runId: p.runId, skip: true, skipStatus: "duplicate" as const };
      if (p.kind === "capped") return { projectId: inputData.projectId, runId: "-", skip: true, skipStatus: "capped" as const };
      states.set(p.state.runId, p.state);
      return { projectId: inputData.projectId, runId: p.state.runId, skip: false };
    },
  });
  const collectStep = createStep({
    id: "collect", inputSchema: Mid, outputSchema: Mid,
    execute: async ({ inputData }) => {
      if (inputData.skip) return inputData;
      await runCollect(deps, get(inputData.runId));
      return inputData;
    },
  });
  const classifyStep = createStep({
    id: "classify", inputSchema: Mid, outputSchema: Mid,
    execute: async ({ inputData }) => {
      if (inputData.skip) return inputData;
      await runClassify(deps, get(inputData.runId));
      return inputData;
    },
  });
  const finish = createStep({
    id: "finish", inputSchema: Mid, outputSchema: Result,
    execute: async ({ inputData }) => {
      if (inputData.skip) return { runId: inputData.runId, status: inputData.skipStatus ?? ("duplicate" as const), counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, embeddings: embedStatusOf(deps) };
      const st = get(inputData.runId);
      try {
        const r = await finishRun(deps, st);
        if (!r) return { runId: inputData.runId, status: "lost" as const, counts: {}, calls: 0, inputTokens: 0, outputTokens: 0, costUsd: null, embeddings: embedStatusOf(deps) }; // another attempt holds the run
        return { runId: r.id, status: r.status === "running" ? ("failed" as const) : r.status, stopReason: r.stopReason, counts: r.counts, calls: r.calls, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd, embeddings: embedStatusOf(deps) };
      } finally {
        states.delete(inputData.runId);
      }
    },
  });

  return createWorkflow({ id: "listenerRun", inputSchema: Input, outputSchema: Result, options: runRecordOptions(rec, { runKind: "listener", trigger: "schedule" }) }).then(claim).then(collectStep).then(classifyStep).then(finish).commit();
}
export type ListenerWorkflow = ReturnType<typeof createListenerWorkflow>;
