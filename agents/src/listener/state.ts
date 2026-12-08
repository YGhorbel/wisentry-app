import type { Brief } from "../brief/schema";
import type { RunClassResolver } from "../registry/classes/run-class";
import type { RegistryRunType } from "../registry/schema";
import type { Embedder, EmbedStatus } from "../ledger/embed";
import type { LedgerStore } from "../ledger/store";
import type { SpendDeps } from "../spend/project-budget";
import type { Budget, Price, RunBudget } from "./budget";
import type { Classify, FitContext } from "./classifier";
import type { Clock } from "./freshness";
import type { SearchQuery, SourceAdapter } from "./sources/types";
import type { ListenerStore } from "./store";

export type ListenerDeps = {
  adapters: SourceAdapter[];
  store: ListenerStore;
  ledger: LedgerStore;
  classify: Classify;
  classifierModel: string;
  embedder?: Embedder;
  /** Why there is no embedder (A5), reported as `embeddings` on the run result. */
  embedStatus?: EmbedStatus;
  embedModel?: string;
  briefs: { latest(projectId: string): Promise<Brief | null> };
  clock: Clock;
  budget: RunBudget;
  price?: Price;
  /** An outer ceiling (the live eval's total) checked and charged by every run's budget. */
  parentBudget?: Budget;
  /** Monthly money limits (P07). Without it a run only has its own caps. */
  spend?: SpendDeps;
  /** Queries per source and community (5 to 10). */
  queriesPerSource?: number;
  /** Also build community-free queries (needed when non-community sources such as forums are configured). */
  plainQueries?: boolean;
  /** Longest look-back, in days (also the first run's window). */
  maxAgeDays?: number;
  /** Search result pages read per query and adapter. */
  maxSearchPages?: number;
  leaseMs?: number;
  /** Most runs started for one project in a UTC day (a cheap brake; every new hour bucket is a new run). */
  maxRunsPerDay?: number;
  /** C3 (ADR #179): the project's class pack decides which adapters a run may read. Left out (tests, evals) every adapter runs. */
  classes?: RunClassResolver;
  /** Q5: the project's crawl page cap setting (null: none). It can only lower budget.maxPages; a failed read claims no run. */
  pageCap?: (projectId: string) => Promise<number | null | undefined>;
  /** Run type the pack is resolved for (default internal_test: every Listener source is internal_test_only today). */
  runType?: RegistryRunType;
};

/** Everything one run needs between steps. Counts hold numbers only; post text never lives here. */
export type RunState = {
  runId: string;
  projectId: string;
  now: Date;
  windowFrom: Date;
  windowTo: Date;
  queries: SearchQuery[];
  negatives: string[];
  fit: FitContext;
  budget: Budget;
  counts: Record<string, number>;
  /** Which attempt holds the run (a lease takeover bumps it); only that attempt may write the result. */
  attempt: number;
  stop?: string;
  /** This run's slice of the monthly limit, closed when the run is finished. */
  pb?: { close(): Promise<void>; capped(): boolean; stopReason(): string | undefined };
  /** Error class of an unexpected throw in a step. The run is recorded as failed and can be resumed. */
  failed?: string;
  leaseLost?: boolean;
  resumed: boolean;
  /** Canonical urls seen this run per adapter (for the unique-hit count). Not persisted. */
  seen?: Set<string>;
  /** Registry ids the project's class pack allows (C3). Left out, no class filter. Ids only. */
  allowed?: ReadonlySet<string>;
};
export const DEFAULT_LEASE_MS = 15 * 60_000;
export const DEFAULT_MAX_RUNS_PER_DAY = 24;
/** Failure counters: a run with any of these is not 'done', so its window does not advance past work that was lost. */
export const FAILURE_KEYS = ["queryFailed", "fetchFailed", "hitFailed", "classifyError", "classifyFallback", "embedFailed"] as const;

export const bump = (st: RunState, key: string, n = 1): void => { st.counts[key] = (st.counts[key] ?? 0) + n; };
/** Counts a rule twice: in total and per source adapter (`key@adapter id`), so per-source-type rates can be read from the run. */
export const bumpFor = (st: RunState, adapterId: string, key: string, n = 1): void => { bump(st, key, n); bump(st, `${key}@${adapterId}`, n); };
export const DEFAULT_MAX_AGE_DAYS = 14;
export const DAY_MS = 86_400_000;

/** Extends the lease. False means another attempt took over: the caller stops and writes nothing. */
export async function holdLease(deps: ListenerDeps, st: RunState): Promise<boolean> {
  if (st.leaseLost) return false;
  const ok = await deps.store.renewLease(st.runId, st.projectId, st.attempt, deps.clock(), deps.leaseMs ?? DEFAULT_LEASE_MS);
  if (!ok) { st.leaseLost = true; st.stop = "lease_lost"; }
  return ok;
}
