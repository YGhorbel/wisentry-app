import type pg from "pg";
import { createBriefService, pgBriefStore } from "../brief/service";
import { logFailure } from "../brief/log";
import { capsFromEnv } from "../insights/quote";
import { pgInsightStore } from "../insights/store-pg";
import { createJudgeAgent, makeJudge } from "../ledger/judge";
import { pgLedgerStore } from "../ledger/store";
import { createBudget, type RunBudget } from "../listener/budget";
import { replayAdapter } from "../listener/sources/replay";
import { assertReadthroughIndependent, assertVerifierIndependent, insightModel, readthroughModel, verifierModel } from "../models";
import { createInsightAgents } from "../insights/agents";
import { createInsightTools } from "../insights/tools";
import { pgListenerStore } from "../listener/store-pg";
import { createContradictionAgent, createPairLabeller } from "./contradictions";
import { createClaimMaker } from "./gapfill";
import { createExperimentAgent, createExperimentWriter } from "./experiments";
import { createReadThrough, createReadThroughAgent } from "./readthrough";
import { createReportRoutes } from "./routes";
import { runReport, type ReportDeps } from "./run";
import { pgReportStore } from "./store";
import { createReportAgent, createSectionWriter } from "./writer";

/** One report's ceilings. A report is about 3 writer calls, 1 label call and 1 read-through call; the rest of the room is gap-fill and the Verifier. */
export const REPORT_BUDGET: RunBudget = { maxModelCalls: 40, maxInputTokens: 120_000, maxOutputTokens: 30_000, maxPages: 8, maxPaidCalls: 6, maxEmbedTexts: 0, maxUsd: 0.15 };

/**
 * Production-shaped wiring for the report (brick 7). Returns undefined unless REPORTS_ENABLED=1, so no report route exists by accident. Fails at boot if the
 * read-through model shares a family with the writers or the Verifier. Gap-fill is OFF unless GAPFILL_SOURCE=replay (a saved-run adapter, development only);
 * a live source is not wired in v1 and a request for one stops the boot (decision 2026-11-15: replay first, live after a separate capped run).
 */
export function createRealReportRoutes(opts: { pool: pg.Pool; internalToken: string; env?: Record<string, string | undefined> }) {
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
    labeller: createPairLabeller(createContradictionAgent(judgeModel)),
    readThrough: createReadThrough(createReadThroughAgent(readthroughModel(env))),
    ...(gapFill ? { gapFill } : {}), clock: () => new Date(),
  };
  return createReportRoutes({
    reports, ledger, briefs, internalToken: opts.internalToken,
    start: ({ projectId, reportId, insightRunIds }) => {
      void runReport(deps, { projectId, reportId, insightRunIds, budget: createBudget(REPORT_BUDGET, price) }).catch((e) => logFailure("report.run", e));
    },
  });
}
