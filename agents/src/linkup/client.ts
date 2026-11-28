import { z } from "zod";
import { BudgetRefused, SourceError } from "../listener/sources/types";
export { BudgetRefused };
import { DEFAULT_PRICES, type LinkupOp } from "./prices";
import type { LinkupQuery } from "./query-guard";

/**
 * The only code that talks to Linkup. Fixed host, key held in a closure (never a property, never logged, never in an error),
 * calls spaced under the 10-per-second organisation limit, every response mapped to a typed SourceError. Errors carry no URL,
 * query, response text or key. Linkup has no idempotency header (checked 2026-11-07): duplicates are prevented by our run key,
 * job key and known-thread check, not here.
 */
const HOST = "https://api.linkup.so/v1";
const SEARCH_TIMEOUT_MS = 30_000;
const FETCH_TIMEOUT_MS = 60_000;

/** `q` is built only by `linkupQuery` (query-guard.ts, H32b): never customer-private data. */
export type SearchBody = {
  q: LinkupQuery; depth: "fast" | "standard" | "deep"; outputType: "searchResults";
  includeDomains?: string[]; excludeDomains?: string[]; fromDate?: string; toDate?: string; maxResults?: number;
};
export type FetchBody = { url: string; mode?: "standard" | "pro"; renderJs?: boolean };
export type LinkupResult = { type: string; name: string; url: string; content: string };

export type Transport = (url: string, init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal }) => Promise<{ status: number; json(): Promise<unknown> }>;
/** Called with the price before every HTTP call. False means the budget refuses: nothing is sent. */
export type Pay = (usd: number, op: LinkupOp) => boolean;

export interface LinkupClient {
  search(body: SearchBody, pay: Pay, signal?: AbortSignal): Promise<LinkupResult[]>;
  fetch(body: FetchBody, pay: Pay, signal?: AbortSignal): Promise<{ markdown: string }>;
}

export const linkupKeyFromEnv = (env: Record<string, string | undefined> = process.env): string | undefined => env.LINKUP_API_KEY?.trim() || undefined;

const defaultTransport: Transport = async (url, init) => fetch(url, init);

const SearchResponse = z.object({
  results: z.array(z.object({ type: z.string().default("text"), name: z.string().default(""), url: z.string().default(""), content: z.string().default("") })),
});
const FetchResponse = z.object({ markdown: z.string() });

const isNoResult = (json: unknown): boolean => {
  const e = (json as { error?: { code?: unknown; message?: unknown } } | null)?.error;
  return /NO_RESULT/i.test(String(e?.code ?? "")) || /no result/i.test(String(e?.message ?? ""));
};

export function createLinkupClient(opts: {
  key: string; transport?: Transport; now?: () => number; sleep?: (ms: number) => Promise<void>; minIntervalMs?: number; prices?: Record<LinkupOp, number>;
}): LinkupClient {
  const key = opts.key?.trim();
  if (!key) throw new Error("LINKUP_API_KEY is not set: Linkup source off");
  const transport = opts.transport ?? defaultTransport;
  const now = opts.now ?? Date.now;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const gap = opts.minIntervalMs ?? 125; // 8 per second, under the documented 10
  const prices = opts.prices ?? DEFAULT_PRICES;
  let last = -Infinity;
  let queue: Promise<void> = Promise.resolve();
  let consecutive429 = 0;

  /** Starts are spaced `gap` apart, also for concurrent callers. */
  const slot = (): Promise<void> => {
    const mine = queue.then(async () => {
      const wait = last + gap - now();
      if (wait > 0) await sleep(wait);
      last = now();
    });
    queue = mine.catch(() => {});
    return mine;
  };

  async function call(path: "/search" | "/fetch", body: unknown, op: LinkupOp, pay: Pay, timeoutMs: number, signal?: AbortSignal): Promise<{ status: number; json: unknown }> {
    if (signal?.aborted) throw new SourceError("transient"); // cancelled: pay nothing, send nothing
    if (!pay(prices[op], op)) throw new BudgetRefused();
    await slot();
    if (signal?.aborted) throw new SourceError("transient");
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), timeoutMs);
    const onAbort = () => ctl.abort();
    signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await transport(`${HOST}${path}`, { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify(body), signal: ctl.signal });
      let json: unknown = undefined;
      try { json = await res.json(); } catch { json = undefined; }
      return { status: res.status, json };
    } catch {
      throw new SourceError("transient"); // network error, timeout or abort: the cause text may carry URLs, so it is dropped
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    }
  }

  /** One table for every status. Returns normally only for 2xx; a no-result 400 is reported through `noResult`. */
  function check(res: { status: number; json: unknown }): "ok" | "no_result" {
    const s = res.status;
    if (s >= 200 && s < 300) { consecutive429 = 0; return "ok"; }
    if (s === 429) {
      consecutive429++;
      throw new SourceError(consecutive429 >= 3 ? "payment" : "blocked", 429); // repeated 429s may mean the credit is gone: stop paying
    }
    consecutive429 = 0;
    if (s === 401) throw new SourceError("auth", s);
    if (s === 402) throw new SourceError("payment", s);
    if (s === 403) throw new SourceError("blocked", s);
    if (s === 404) throw new SourceError("not_found", s);
    if (s === 400 && isNoResult(res.json)) return "no_result";
    if (s === 400 || s === 409) throw new SourceError("bad_request", s);
    throw new SourceError("transient", s);
  }

  return {
    async search(body, pay, signal) {
      const res = await call("/search", body, `search_${body.depth}` as LinkupOp, pay, SEARCH_TIMEOUT_MS, signal);
      if (check(res) === "no_result") return [];
      const parsed = SearchResponse.safeParse(res.json);
      if (!parsed.success) throw new SourceError("transient");
      return parsed.data.results;
    },
    async fetch(body, pay, signal) {
      const op = `fetch_${body.mode === "pro" ? "pro" : "standard"}${body.renderJs ? "_js" : ""}` as LinkupOp;
      const res = await call("/fetch", body, op, pay, FETCH_TIMEOUT_MS, signal);
      if (check(res) === "no_result") throw new SourceError("not_found", 400);
      const parsed = FetchResponse.safeParse(res.json);
      if (!parsed.success) throw new SourceError("transient");
      return { markdown: parsed.data.markdown };
    },
  };
}
