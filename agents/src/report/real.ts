import type pg from "pg";
import { createBriefService, pgBriefStore } from "../brief/service";
import { logFailure } from "../brief/log";
import { capsFromEnv } from "../insights/quote";
import { pgInsightStore } from "../insights/store-pg";
import { createJudgeAgent, makeJudge } from "../ledger/judge";
import { pgLedgerStore } from "../ledger/store";
import { createBudget } from "../listener/budget";
import type { RunRecordDeps } from "../harness/run-record";
import { replayAdapter } from "../listener/sources/replay";
import { assertReadthroughIndependent, assertVerifierIndependent, insightModel, readthroughModel, verifierModel } from "../models";
import { createInsightAgents } from "../insights/agents";
import { createInsightTools } from "../insights/tools";
import { pgListenerStore } from "../listener/store-pg";
import { createContradictionAgent, createPairLabeller } from "./contradictions";
import { createClaimMaker } from "./gapfill";
import { createExperimentAgent, createExperimentWriter } from "./experiments";
import { createReadThrough, createReadThroughAgent } from "./readthrough";
import { pgVisStore } from "../visibility/store-pg";
import { pgEventStore } from "../feeds/events";
import { pgPageWatchStore } from "../pagewatch/store";
import { createReportRoutes } from "./routes";
import type { ReportDeps } from "./run";
import { createReportWorkflow } from "./workflow";
import { pgReportStore } from "./store";
import { openProjectBudget } from "../spend/project-budget";
import { spendDepsFrom } from "../spend/config";
import { pgSpendStore } from "../spend/store-pg";
import { pgInboxStore } from "../inbox/store";
import { liveRate, reportScoreLine, sampled } from "./live-score";
import { createReportAgent, createSectionWriter } from "./writer";

/** Dollars held for one report in the monthly record (SPEND_HOLD_USD_REPORT). A full report cost about $0.50 in the live runs, so $0.75 leaves room. */
export const reportHoldUsd = (env: Record<string, string | undefined>): number => { const n = Number(env.SPEND_HOLD_USD_REPORT); return env.SPEND_HOLD_USD_REPORT?.trim() && Number.isFinite(n) && n > 0 ? n : 0.75; };

/**
 * Production-shaped wiring for the report (brick 7): its routes and the reportRun workflow they start (H18, report/workflow.ts). Returns undefined
 * unless REPORTS_ENABLED=1, so no report route exists by accident. Fails at boot if the
 * read-through model shares a family with the writers or the Verifier. Gap-fill is OFF unless GAPFILL_SOURCE=replay (a saved-run adapter, development only);
 * a live source is not wired in v1 and a request for one stops the boot (decision 2026-11-15: replay first, live after a separate capped run).
 */
export function createRealReportRoutes(opts: { pool: pg.Pool; internalToken: string; env?: Record<string, string | undefined>; rec?: RunRecordDeps }) {
  const env = opts.env ?? process.env;
  if (env.REPORTS_ENABLED?.trim() !== "1") return undefined;
  assertVerifierIndependent(env);
  assertReadthroughIndependent(env);
  const gap = env.GAPFILL_SOURCE?.trim();
  if (gap && gap !== "replay") throw new Error(`GAPFILL_SOURCE "${gap}" is not available: only "replay" is wired in v1`);
  if (gap === "replay" && env.DEPLOY_ENV === "production") throw new Error("GAPFILL_SOURCE=replay is for development only");

  const ledger = pgLedgerStore(opts.pool), insights = pgInsightStore(opts.pool), reports = pgReportStore(opts.pool);
  const briefs = createBriefService(pgBriefStore(opts.pool));
  const judgeModel = verifierModel(env);
  const judge = makeJudge(createJudgeAgent(judgeModel), judgeModel);
  const { price } = capsFromEnv(env);
  const writerModel = insightModel(env);

  let gapFill: ReportDeps["gapFill"];
  if (gap === "replay") {
    const dir = env.GAPFILL_REPLAY_DIR?.trim();
    if (!dir) throw new Error("GAPFILL_SOURCE=replay needs GAPFILL_REPLAY_DIR");
    const knownIds = ledger.knownIds.bind(ledger);
    const tools = createInsightTools({ ledger, listener: pgListenerStore(opts.pool), briefs, budget: createBudget({ maxModelCalls: 0, maxInputTokens: 0, maxOutputTokens: 0, maxPages: 0, maxPaidCalls: 0, maxEmbedTexts: 0, maxUsd: 0 }) });
    const agents = createInsightAgents(writerModel, { knownIds, tools });
    gapFill = { adapter: replayAdapter({ dir }), makeClaims: (ctx) => createClaimMaker({ ledger, agents, judge, clock: () => new Date() }, ctx) };
  }

  const deps: ReportDeps = {
    reports, insights, ledger, briefs,
    writer: createSectionWriter(createReportAgent(writerModel)), writerModel,
    sentenceJudge: judge,
    experimentWriter: createExperimentWriter(createExperimentAgent(writerModel)),
    labeller: createPairLabeller(createContradictionAgent(judgeModel), judgeModel),
    readThrough: createReadThrough(createReadThroughAgent(readthroughModel(env)), readthroughModel(env)),
    ...(gapFill ? { gapFill } : {}), clock: () => new Date(),
  };
  // Monthly money limits (P07): the run default is the writer model; the read-through and the contradiction labeller name their own model on every call (8-a). The run's hold is the ceiling.
  // A refused run opens one inbox item per project and month (or UTC day, H20) through these deps, so a founder can raise the limit or wait (P10, H21).
  const spend = spendDepsFrom(pgSpendStore(opts.pool), env, writerModel, pgInboxStore(opts.pool));
  const holdUsd = reportHoldUsd(env);
  const workflow = createReportWorkflow({
    report: deps, spend, holdUsd, price,
    onDone: (done) => { if (sampled(liveRate(env))) console.info(JSON.stringify(reportScoreLine(done))); }, // counts only
  }, opts.rec);
  const routes = createReportRoutes({
    reports, ledger, briefs, internalToken: opts.internalToken, entities: (projectId) => pgVisStore(opts.pool).listEntities(projectId),
    events: pgEventStore(opts.pool), watches: pgPageWatchStore(opts.pool),
    admit: async (projectId) => {
      const probe = await openProjectBudget(spend, { projectId, runKind: "report", runId: `probe-${projectId}-${Date.now()}`, holdUsd });
      if (!probe.ok) return probe; // the cap item was opened by openProjectBudget
      await probe.close();
      return { ok: true };
    },
    start: ({ projectId, reportId, insightRunIds }) => {
      // H18: the run is the reportRun workflow, so it has an app.runs row and its spend carries the Mastra run id.
      void (async () => { const run = await workflow.createRun(); await run.start({ inputData: { projectId, reportId, insightRunIds } }); })()
        .catch(async (e) => { // the run never started (storage down, a bad input): end the report now rather than wait for the stale sweep
          logFailure("report.run", e);
          try {
            if ((await reports.getReport(projectId, reportId))?.status === "running") {
              await reports.finishReport(projectId, reportId, { status: "failed", contradictions: [], gaps: [{ reason: "section_failed" }], readthrough: "skipped", counts: { "gap.section_failed": 1 }, costUsd: 0, now: new Date() });
            }
          } catch (e2) { logFailure("report.close", e2); }
        });
    },
  });
  return { routes, workflow };
}
