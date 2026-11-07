import type { Engagement } from "../post";

/** Source adapter interface (P13). Adding or dropping a route never touches the agents. */
export type SearchQuery = { text: string; community?: string; intent: "pain" | "mention"; hash: string };
export type SearchHit = { url: string; title: string; snippet: string; community?: string; postedAt?: string; engagement?: Engagement };
export type FetchedPage = { url: string; title: string; text: string; fetchedAt: string; postedAt?: string; engagement?: Engagement };

/** auth = 401, payment = 402, blocked = 403/429/robots, not_found = 404/unknown, transient = retryable, bad_request = 400/409 (never retried). */
export type SourceErrorKind = "auth" | "payment" | "blocked" | "not_found" | "transient" | "bad_request";
export class SourceError extends Error {
  constructor(public readonly kind: SourceErrorKind, public readonly status?: number) {
    super(`source error: ${kind}${status ? ` ${status}` : ""}`); // never carries a URL or text
    this.name = "SourceError";
  }
}

export interface SourceAdapter {
  id: string;
  /** A paid adapter's calls are quoted against the run budget and carry an idempotency key (5c). */
  paid: boolean;
  pageSize: number;
  search(q: SearchQuery, page: number, opts: { signal?: AbortSignal }): Promise<{ hits: SearchHit[]; hasMore: boolean }>;
  fetch(url: string, opts: { signal?: AbortSignal }): Promise<FetchedPage>;
}
