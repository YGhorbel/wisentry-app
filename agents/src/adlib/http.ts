import { SourceError } from "../listener/sources/types";
import type { JsonTransport } from "./types";

/** HTTP status to a SourceError kind, as the listener sources do. The error never carries the URL or the body. */
export function statusError(status: number): SourceError {
  if (status === 401) return new SourceError("auth", status);
  if (status === 402) return new SourceError("payment", status);
  if (status === 403 || status === 429) return new SourceError("blocked", status);
  if (status === 404) return new SourceError("not_found", status);
  if (status === 400 || status === 409 || status === 422) return new SourceError("bad_request", status);
  return new SourceError("transient", status);
}

export type Clock = { now?: () => number; sleep?: (ms: number) => Promise<void> };

/**
 * One GET returning JSON through an injected transport, spaced at least `minIntervalMs` from the previous call of the same client.
 * An aborted signal sends nothing. A thrown transport error becomes `transient` with no URL or text.
 */
export function jsonClient(transport: JsonTransport, minIntervalMs: number, clock: Clock = {}) {
  const now = clock.now ?? (() => Date.now());
  const sleep = clock.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  let last = Number.NEGATIVE_INFINITY;
  return async function getJson(url: string, headers: Record<string, string>, signal?: AbortSignal): Promise<unknown> {
    if (signal?.aborted) throw new SourceError("transient");
    const wait = last + minIntervalMs - now();
    if (wait > 0) await sleep(wait);
    if (signal?.aborted) throw new SourceError("transient");
    last = now();
    let res: Awaited<ReturnType<JsonTransport>>;
    try {
      res = await transport(url, { method: "GET", headers, signal });
    } catch {
      throw new SourceError("transient");
    }
    if (res.status < 200 || res.status >= 300) throw statusError(res.status);
    try {
      return await res.json();
    } catch {
      throw new SourceError("bad_request");
    }
  };
}

/** Today in UTC as YYYY-MM-DD. */
export const todayUtc = (): string => new Date().toISOString().slice(0, 10);
