import type pg from "pg";
import { createLinkupClient, linkupKeyFromEnv } from "../linkup/client";
import { pricesFromEnv } from "../linkup/prices";
import { createBriefService, pgBriefStore } from "../brief/service";
import { embedderFromEnv } from "../ledger/embed";
import { pgLedgerStore } from "../ledger/store";
import { modelFor } from "../models";
import { spendDepsFrom } from "../spend/config";
import { pgInboxStore } from "../inbox/store";
import { pgSpendStore } from "../spend/store-pg";
import { budgetFromEnv } from "./budget";
import { createClassifierAgent, makeClassify } from "./classifier";
import { loadDomains } from "./sources/domains";
import { linkupAdapter } from "./sources/linkup";
import { g1RunsDir, replayAdapter } from "./sources/replay";
import type { SourceAdapter } from "./sources/types";
import type { Clock } from "./freshness";
import type { ListenerDeps } from "./state";
import type { RunClassResolver } from "../registry/classes/run-class";
import { pgListenerStore } from "./store-pg";
import { crawlCapSetting } from "../crawl-cap";
import { pgVisStore } from "../visibility/store-pg";

export const LINKUP_TYPES = ["forum", "community", "review", "news"] as const;

/** LISTENER_SOURCES lists `linkup` (comma separated, any case). */
export const linkupWanted = (env: Record<string, string | undefined>): boolean =>
  (env.LISTENER_SOURCES ?? "").split(",").map((x) => x.trim().toLowerCase()).includes("linkup");

/** Off unless LISTENER_SOURCES lists `linkup`. A missing key prints one line and leaves Linkup off. Never logs the key. */
export function linkupAdapters(env: Record<string, string | undefined>, clock: Clock): SourceAdapter[] {
  if (!linkupWanted(env)) return [];
  const key = linkupKeyFromEnv(env);
  if (!key) { console.warn("LINKUP_API_KEY is not set: Linkup source off"); return []; }
  const client = createLinkupClient({ key, prices: pricesFromEnv(env) });
  const domains = loadDomains();
  return LINKUP_TYPES.map((type) => linkupAdapter({ client, domains, type, clock }));
}

/**
 * Production-shaped wiring: the replay source (LISTENER_REPLAY_DIR) and, when asked for, the Linkup source types.
 * Returns undefined when neither is configured, so nothing listener-related is registered by accident.
 */
export function createRealListenerDeps(opts: { pool: pg.Pool; env?: Record<string, string | undefined>; classes?: RunClassResolver }): ListenerDeps | undefined {
  const env = opts.env ?? process.env;
  const clock: Clock = () => new Date();
  const dir = g1RunsDir(env);
  const adapters: SourceAdapter[] = [];
  if (env.LISTENER_REPLAY_DIR?.trim() && dir) adapters.push(replayAdapter({ dir }));
  adapters.push(...linkupAdapters(env, clock));
  if (adapters.length === 0) return undefined;
  const model = modelFor("cheap", env);
  const { budget, price } = budgetFromEnv(env);
  return {
    adapters,
    store: pgListenerStore(opts.pool),
    ledger: pgLedgerStore(opts.pool),
    classify: makeClassify(createClassifierAgent(model), model),
    classifierModel: model,
    // A5: free mode builds no Bedrock client and says so; bedrock mode keeps its existing check on AWS_ACCESS_KEY_ID.
    // The vectors' model, version and size travel on the embedder (embedder.space) and are stored with each vector.
    ...embedderFromEnv(env, { credentials: (e) => !!e.AWS_ACCESS_KEY_ID?.trim() }),
    briefs: createBriefService(pgBriefStore(opts.pool)),
    clock,
    budget,
    price,
    spend: spendDepsFrom(pgSpendStore(opts.pool), env, model, pgInboxStore(opts.pool)), // H21: a cap refusal opens the cap item
    plainQueries: adapters.some((a) => a.id.startsWith("linkup:")),
    pageCap: crawlCapSetting(pgVisStore(opts.pool)), // Q5: the project setting can only lower maxPages
    ...(opts.classes ? { classes: opts.classes } : {}), // C3: the server always passes the class resolver
  };
}
