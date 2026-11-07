import type pg from "pg";
import { createBriefService, pgBriefStore } from "../brief/service";
import { bedrockEmbedder } from "../ledger/embed";
import { pgLedgerStore } from "../ledger/store";
import { embedModelId, modelFor } from "../models";
import { budgetFromEnv } from "./budget";
import { createClassifierAgent, makeClassify } from "./classifier";
import { g1RunsDir, replayAdapter } from "./sources/replay";
import type { SourceAdapter } from "./sources/types";
import type { ListenerDeps } from "./state";
import { pgListenerStore } from "./store-pg";

/**
 * Production-shaped wiring, replay source only (brick 5). Other adapters arrive in 5c.
 * Returns undefined when no replay folder is configured, so nothing listener-related is registered by accident.
 */
export function createRealListenerDeps(opts: { pool: pg.Pool; env?: Record<string, string | undefined> }): ListenerDeps | undefined {
  const env = opts.env ?? process.env;
  const dir = g1RunsDir(env);
  if (!env.LISTENER_REPLAY_DIR?.trim() || !dir) return undefined;
  const adapters: SourceAdapter[] = [replayAdapter({ dir })];
  const model = modelFor("cheap", env);
  const { budget, price } = budgetFromEnv(env);
  return {
    adapters,
    store: pgListenerStore(opts.pool),
    ledger: pgLedgerStore(opts.pool),
    classify: makeClassify(createClassifierAgent(model), model),
    classifierModel: model,
    embedder: env.AWS_ACCESS_KEY_ID?.trim() ? bedrockEmbedder(env) : undefined,
    embedModel: embedModelId(env),
    briefs: createBriefService(pgBriefStore(opts.pool)),
    clock: () => new Date(),
    budget,
    price,
  };
}
