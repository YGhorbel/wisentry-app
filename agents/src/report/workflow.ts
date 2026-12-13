import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { logFailure } from "../brief/log";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import { INSIGHT_RUN_ID_RE } from "../insights/schema";
import { createBudget, type Price, type RunBudget } from "../listener/budget";
import { countByReason } from "../reasons";
import { openProjectBudget, type SpendDeps } from "../spend/project-budget";
import { runReport, type ReportDeps } from "./run";
import { REPORT_ID_RE, type Report } from "./schema";

/**
 * reportRun workflow (H18 for the report). The report is one Mastra step around runReport, so every report run has an app.runs row (H2) whose
 * module run id is the report id, its spend events carry the Mastra run id (spend_events.wf_run_id), and the H19 sweep frees its hold. The
 * spend hold stays keyed by the report id. autoRestartActiveRuns is off: a report whose process died is closed by the sweeps (app.runs by
 * harness/abandon.ts, app.reports by report/sweep.ts), never re-run at boot, so it never spends twice. Step input and output hold ids and
 * counts only (Mastra snapshots store them): never section text or idea text.
 */
export const REPORT_WORKFLOW = "reportRun";

const Input = z.object({
  projectId: z.string().min(1).max(200),
  reportId: z.string().regex(REPORT_ID_RE),
  insightRunIds: z.array(z.string().regex(INSIGHT_RUN_ID_RE)).min(1).max(6), // the same bounds as POST /reports (routes.ts)
});
export type ReportRunInput = z.infer<typeof Input>;
const Result = z.object({
  reportId: z.string(),
  status: z.enum(["done", "failed", "cancelled"]),
  stopReason: z.string().optional(),
  counts: z.record(z.string(), z.number()),
});

/** A full report: about 3 writer calls, 1 label call and 1 read-through call; the rest of the room is gap-fill and the Verifier. */
export const REPORT_BUDGET: RunBudget = { maxModelCalls: 40, maxInputTokens: 120_000, maxOutputTokens: 30_000, maxPages: 8, maxPaidCalls: 6, maxEmbedTexts: 0, maxUsd: 0.15 };

export type ReportWorkflowDeps = {
  report: ReportDeps; spend: SpendDeps;
  /** Dollars held for the run in the monthly record (SPEND_HOLD_USD_REPORT). */
  holdUsd: number;
  price?: Price;
  /** Called with the finished report (the sampled live score line). A throw is logged, never fails the run. */
  onDone?: (r: Report) => void;
};

const gapCounts = (r: Report | undefined): Record<string, number> => (r ? countByReason(r.gaps.map((g) => g.reason)) : {});

/** Best effort: ends a still-running report failed with one named gap. A report already finished is left as it is. */
async function closeFailed(deps: ReportWorkflowDeps, projectId: string, reportId: string, reason: string): Promise<void> {
  try {
    if ((await deps.report.reports.getReport(projectId, reportId))?.status !== "running") return;
    await deps.report.reports.finishReport(projectId, reportId, { status: "failed", contradictions: [], gaps: [{ reason }], readthrough: "skipped", counts: { [`gap.${reason}`]: 1 }, costUsd: 0, now: deps.report.clock() });
  } catch (e) { logFailure("report.close", e); }
}

async function execute(deps: ReportWorkflowDeps, input: ReportRunInput, wfRunId: string): Promise<z.infer<typeof Result>> {
  const { projectId, reportId, insightRunIds } = input;
  try {
    const pb = await openProjectBudget(deps.spend, { projectId, runKind: "report", runId: reportId, holdUsd: deps.holdUsd, wfRunId });
    if (!pb.ok) { // another run took the room between the admit check and now: the report ends failed with the reason named
      await closeFailed(deps, projectId, reportId, pb.reason);
      return { reportId, status: "cancelled", stopReason: pb.reason, counts: { [pb.reason]: 1 } };
    }
    try {
      const stoppedBy = () => (pb.capped() ? pb.stopReason() ?? "monthly_cap" : undefined);
      const done = await runReport(deps.report, { projectId, reportId, insightRunIds, budget: createBudget(REPORT_BUDGET, deps.price, pb.budget), stoppedBy });
      try { deps.onDone?.(done); } catch (e) { logFailure("report.onDone", e); }
      const cause = stoppedBy();
      return { reportId, status: done.status === "done" ? "done" : "failed", ...(cause ? { stopReason: cause } : {}), counts: gapCounts(done) };
    } finally { await pb.close(); }
  } catch (e) {
    await closeFailed(deps, projectId, reportId, "section_failed");
    throw e; // the Mastra run ends failed, so its app.runs row does too
  }
}

export function createReportWorkflow(deps: ReportWorkflowDeps, rec?: RunRecordDeps) {
  const run = createStep({ id: "run", inputSchema: Input, outputSchema: Result, execute: async ({ inputData, runId }) => execute(deps, inputData, runId) });
  return createWorkflow({
    id: REPORT_WORKFLOW, inputSchema: Input, outputSchema: Result,
    options: runRecordOptions(rec, { runKind: "report", trigger: "founder", autoRestartActiveRuns: false, moduleRunIdOf: (i) => (typeof i.reportId === "string" ? i.reportId : undefined) }),
  }).then(run).commit();
}
export type ReportWorkflow = ReturnType<typeof createReportWorkflow>;
