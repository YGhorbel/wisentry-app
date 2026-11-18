import type { Engagement } from "../post";

/** Source adapter interface (P13). Adding or dropping a route never touches the agents. */
export type SearchQuery = { text: string; community?: string; intent: "pain" | "mention"; hash: string };
export type SearchHit = { url: string; title: string; snippet: string; community?: string; postedAt?: string; /** true when postedAt came from a date in the result */ dated?: boolean; engagement?: Engagement };
export type FetchedPage = { url: string; title: string; text: string; fetchedAt: string; postedAt?: string; engagement?: Engagement };

/** auth = 401, payment = 402, blocked = 403/429/robots, not_found = 404/unknown, transient = retryable, bad_request = 400/409 (never retried). */
export type SourceErrorKind = "auth" | "payment" | "blocked" | "not_found" | "transient" | "bad_request";
export class SourceError extends Error {
  constructor(public readonly kind: SourceErrorKind, public readonly status?: number) {
    super(`source error: ${kind}${status ? ` ${status}` : ""}`); // never carries a URL or text
    this.name = "SourceError";
  }
}

/** Called with the dollar price before every paid HTTP call; false means the run budget refuses and nothing is sent. */
export type Pay = (usd: number, op: string) => boolean;
export type CallOpts = { signal?: AbortSignal; pay?: Pay; /** YYYY-MM-DD, start of the search window */ fromDate?: string };

/** Thrown by a paid adapter when the run budget refuses a call (nothing was sent). It is a stop, not a source failure. */
export class BudgetRefused extends Error {
  constructor() { super("budget refused the call"); this.name = "BudgetRefused"; }
}

export interface SourceAdapter {
  id: string;
  /** A paid adapter's calls are quoted against the run budget and carry an idempotency key (5c). */
  paid: boolean;
  /** Ledger type for what this adapter reads. Left out, a page is stored as a community "post". */
  sourceType?: "review" | "news";
  pageSize: number;
  search(q: SearchQuery, page: number, opts: CallOpts): Promise<{ hits: SearchHit[]; hasMore: boolean }>;
  fetch(url: string, opts: CallOpts): Promise<FetchedPage>;
  /** Optional: counts kept since the last call (for example results dropped by the allow-list); returned and reset. Numbers only. */
  takeCounts?(): Record<string, number>;
}
