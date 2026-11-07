import type { Brief } from "../brief/schema";
import type { Embedder } from "../ledger/embed";
import type { LedgerStore } from "../ledger/store";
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
  embedModel?: string;
  briefs: { latest(projectId: string): Promise<Brief | null> };
  clock: Clock;
  budget: RunBudget;
  price?: Price;
  /** Longest look-back, in days (also the first run's window). */
  maxAgeDays?: number;
  /** Search result pages read per query and adapter. */
  maxSearchPages?: number;
  leaseMs?: number;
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
  stop?: string;
  resumed: boolean;
};

export const bump = (st: RunState, key: string, n = 1): void => { st.counts[key] = (st.counts[key] ?? 0) + n; };
export const DEFAULT_MAX_AGE_DAYS = 14;
export const DAY_MS = 86_400_000;
