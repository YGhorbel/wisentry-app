import type pg from "pg";
import { createBriefService, pgBriefStore } from "../brief/service";
import { bedrockEmbedder } from "../ledger/embed";
import { createJudgeAgent, makeJudge } from "../ledger/judge";
import { pgLedgerStore } from "../ledger/store";
import { createBudget } from "../listener/budget";
import { pgListenerStore } from "../listener/store-pg";
import { assertVerifierIndependent, modelFor, verifierModel } from "../models";
import { createInsightAgents } from "./agents";
import { createThemeLabeller } from "./label";
import { capsFromEnv } from "./quote";
import { createQuoteMiner } from "./quotes";
import { pgInsightStore } from "./store-pg";
import { createInsightTools } from "./tools";
import type { InsightWorkflowDeps } from "./workflows";

/** Credentials are the standard AWS environment variables; without them there is no embedder and the modes run filter-only. */
export const hasAwsCredentials = (env: Record<string, string | undefined>): boolean => !!(env.AWS_ACCESS_KEY_ID?.trim() || env.AWS_PROFILE?.trim());

/**
 * Production-shaped wiring for the insight modes (brick 6). Returns undefined unless INSIGHTS_ENABLED=1, so nothing insight-related is
 * registered by accident (Mastra's own REST routes would start a run for any project id: findings 21 and 58, ownership waits for D3).
 * Fails at boot if the Verifier's judge shares a model family with the claim writers.
 */
export function createRealInsightDeps(opts: { pool: pg.Pool; env?: Record<string, string | undefined> }): InsightWorkflowDeps | undefined {
  const env = opts.env ?? process.env;
  if (env.INSIGHTS_ENABLED?.trim() !== "1") return undefined;
  assertVerifierIndependent(env);
  const ledger = pgLedgerStore(opts.pool), listener = pgListenerStore(opts.pool);
  const briefs = createBriefService(pgBriefStore(opts.pool));
  const embedder = hasAwsCredentials(env) ? bedrockEmbedder(env) : undefined;
  const knownIds = ledger.knownIds.bind(ledger);
  // The tools take the run's budget from the request context; this zero-allowance default makes a missing meter fail closed.
  const tools = createInsightTools({ ledger, listener, briefs, embedder, budget: createBudget({ maxModelCalls: 0, maxInputTokens: 0, maxOutputTokens: 0, maxPages: 0, maxPaidCalls: 0, maxEmbedTexts: 0 }) });
  const { caps, price } = capsFromEnv(env);
  const judgeModel = verifierModel(env);
  return {
    ledger, listener, briefs, embedder, insights: pgInsightStore(opts.pool),
    agents: createInsightAgents(modelFor("mid", env), { knownIds, tools }),
    labeller: createThemeLabeller(modelFor("cheap", env), knownIds),
    miner: createQuoteMiner(modelFor("cheap", env), knownIds),
    judge: makeJudge(createJudgeAgent(judgeModel), judgeModel),
    clock: () => new Date(), caps, price,
  };
}
