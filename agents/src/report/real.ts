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
import { pgVisStore } from "../visibility/store-pg";
import { pgEventStore } from "../feeds/events";
import { pgPageWatchStore } from "../pagewatch/store";
import { createReportRoutes } from "./routes";
import { runReport, type ReportDeps } from "./run";
import { pgReportStore } from "./store";
import { openProjectBudget } from "../spend/project-budget";
import { spendDepsFrom } from "../spend/config";
import { pgSpendStore } from "../spend/store-pg";
import { pgInboxStore } from "../inbox/store";
import { liveRate, reportScoreLine, sampled } from "./live-score";
import { createReportAgent, createSectionWriter } from "./writer";

/** One report's ceilings. A report is about 3 writer calls, 1 label call and 1 read-through call; the rest of the room is gap-fill and the Verifier. */
/** Dollars held for one report in the monthly record (SPEND_HOLD_USD_REPORT). A full report cost about $0.50 in the live runs, so $0.75 leaves room. */
export const reportHoldUsd = (env: Record<string, string | undefined>): number => { const n = Number(env.SPEND_HOLD_USD_REPORT); return env.SPEND_HOLD_USD_REPORT?.trim() && Number.isFinite(n) && n > 0 ? n : 0.75; };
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
    labeller: createPairLabeller(createContradictionAgent(judgeModel), judgeModel),
    readThrough: createReadThrough(createReadThroughAgent(readthroughModel(env)), readthroughModel(env)),
    ...(gapFill ? { gapFill } : {}), clock: () => new Date(),
  };
  // Monthly money limits (P07): the run default is the writer model; the read-through and the contradiction labeller name their own model on every call (8-a). The run's hold is the ceiling.
  const spend = spendDepsFrom(pgSpendStore(opts.pool), env, writerModel);
  const holdUsd = reportHoldUsd(env);
  const inbox = pgInboxStore(opts.pool);
  return createReportRoutes({
    reports, ledger, briefs, internalToken: opts.internalToken, entities: (projectId) => pgVisStore(opts.pool).listEntities(projectId),
    events: pgEventStore(opts.pool), watches: pgPageWatchStore(opts.pool),
    admit: async (projectId) => {
      const probe = await openProjectBudget(spend, { projectId, runKind: "report", runId: `probe-${projectId}-${Date.now()}`, holdUsd });
      if (!probe.ok) { // one inbox item per project and month, so a founder can raise the limit or wait (P10)
        const now = new Date();
        await inbox.open({ projectId, gate: "monthly_cap", runKind: "report", runId: `cap-${now.toISOString().slice(0, 7)}`, now, detail: { reason: probe.reason, raiseUsd: 5 }, resume: { kind: "limit", actions: probe.reason === "total_cap" ? ["wait"] : ["raise_limit", "wait"] } }).catch((e) => logFailure("report.inbox", e));
        return probe;
      }
      await probe.close();
      return { ok: true };
    },
    start: ({ projectId, reportId, insightRunIds }) => {
      void (async () => {
        const pb = await openProjectBudget(spend, { projectId, runKind: "report", runId: reportId, holdUsd });
        if (!pb.ok) { // another run took the room between the check and now: the report ends failed with the reason named
          await reports.finishReport(projectId, reportId, { status: "failed", contradictions: [], gaps: [{ reason: pb.reason }], readthrough: "skipped", counts: { [`gap.${pb.reason}`]: 1 }, costUsd: 0, now: new Date() });
          return;
        }
        try {
          const done = await runReport(deps, { projectId, reportId, insightRunIds, budget: createBudget(REPORT_BUDGET, price, pb.budget), stoppedBy: () => (pb.capped() ? "monthly_cap" : undefined) });
          if (sampled(liveRate(env))) console.info(JSON.stringify(reportScoreLine(done))); // counts only
        } finally { await pb.close(); }
      })().catch((e) => logFailure("report.run", e));
    },
  });
}
