import type pg from "pg";
import { createBriefService, pgBriefStore } from "../brief/service";
import { embedderFromEnv, hasAwsCredentials } from "../ledger/embed";
import { localSimFromEnv, localSpecOf } from "../ledger/local-embed";
import { createJudgeAgent, makeJudge } from "../ledger/judge";
import { pgLedgerStore } from "../ledger/store";
import { createBudget } from "../listener/budget";
import { spendDepsFrom } from "../spend/config";
import { pgSpendStore } from "../spend/store-pg";
import { pgInboxStore } from "../inbox/store";
import { pgListenerStore } from "../listener/store-pg";
import { assertVerifierIndependent, insightModel, modelFor, verifierModel } from "../models";
import { createInsightAgents } from "./agents";
import { createThemeLabeller } from "./label";
import { capsFromEnv } from "./quote";
import { createQuoteMiner } from "./quotes";
import { pgInsightStore } from "./store-pg";
import { createInsightTools } from "./tools";
import type { InsightWorkflowDeps } from "./workflows";
import type { RunClassResolver } from "../registry/classes/run-class";

export { hasAwsCredentials };

/**
 * Production-shaped wiring for the insight modes (brick 6). Returns undefined unless INSIGHTS_ENABLED=1, so nothing insight-related is
 * registered by accident (Mastra's own REST routes would start a run for any project id: findings 21 and 58, ownership waits for D3).
 * Fails at boot if the Verifier's judge shares a model family with the claim writers, or (local embedder) on a bad similarity threshold.
 */
export function createRealInsightDeps(opts: { pool: pg.Pool; env?: Record<string, string | undefined>; classes?: RunClassResolver }): InsightWorkflowDeps | undefined {
  const env = opts.env ?? process.env;
  if (env.INSIGHTS_ENABLED?.trim() !== "1") return undefined;
  assertVerifierIndependent(env);
  const ledger = pgLedgerStore(opts.pool), listener = pgListenerStore(opts.pool);
  const briefs = createBriefService(pgBriefStore(opts.pool));
  const { embedder, embedStatus, embedSpace } = embedderFromEnv(env); // A5: free mode builds no Bedrock client and says so
  const localSpec = localSpecOf(embedSpace);
  if (localSpec) localSimFromEnv(env, localSpec); // a bad or missing LOCAL_EMBED_MATCH_SIM or LOCAL_EMBED_MIN_SIM fails at boot, not mid-run
  const knownIds = ledger.knownIds.bind(ledger);
  // The tools take the run's budget from the request context; this zero-allowance default makes a missing meter fail closed.
  const tools = createInsightTools({ ledger, listener, briefs, embedder, budget: createBudget({ maxModelCalls: 0, maxInputTokens: 0, maxOutputTokens: 0, maxPages: 0, maxPaidCalls: 0, maxEmbedTexts: 0, maxUsd: 0 }) });
  const { caps, price } = capsFromEnv(env);
  const judgeModel = verifierModel(env);
  return {
    ledger, listener, briefs, embedder, embedStatus, embedSpace, insights: pgInsightStore(opts.pool),
    agents: createInsightAgents(insightModel(env), { knownIds, tools }),
    labeller: createThemeLabeller(modelFor("cheap", env), knownIds),
    miner: createQuoteMiner(modelFor("cheap", env), knownIds),
    judge: makeJudge(createJudgeAgent(judgeModel), judgeModel),
    clock: () => new Date(), caps, price,
    spend: spendDepsFrom(pgSpendStore(opts.pool), env, insightModel(env), pgInboxStore(opts.pool)), // H21: a cap refusal opens the cap item
    inbox: pgInboxStore(opts.pool),
    ...(opts.classes ? { classes: opts.classes } : {}), // C3: the server always passes the class resolver
  };
}
