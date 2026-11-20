import { isIP } from "node:net";
import { logFailure } from "./log";
import { robotsAllows } from "./robots";
import { isPublicAddress } from "./ssrf";

export type FetchFailure =
  | "invalid_url" | "blocked_address" | "robots_disallowed" | "robots_unreachable" | "too_many_redirects" | "too_large"
  | "timeout" | "bad_content_type" | "http_error" | "network_error" | "dns_error";
export type FetchResult =
  | { ok: true; finalUrl: string; status: number; html: string; /** Addresses requested before the final one, in order (empty when there was no redirect). */ chain?: string[]; /** The X-Robots-Tag response header of the final response, when it sent one. */ xRobotsTag?: string }
  | { ok: false; reason: FetchFailure; status?: number };

export type TransportRequest = { url: URL; ip: string; signal: AbortSignal; maxBytes: number; headers: Record<string, string> };
export type TransportReply = { status: number; headers: Record<string, string>; body: string; truncated: boolean };
export type Transport = (req: TransportRequest) => Promise<TransportReply>;

export type FetchDeps = {
  lookup: (host: string) => Promise<string[]>;
  transport: Transport;
  userAgent: string;
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  /** Extra content types accepted besides HTML (a substring match, for example "xml" for a feed). Default: none. */
  extraContentTypes?: string[];
  /** Test-only: skip the port and address checks so a local server can stand in for the internet. */
  unsafeAllowLocalForTests?: boolean;
  /** Optional per-run cache of robots.txt replies, keyed by origin. A crawl passes one so each host's robots.txt is fetched once. Default: none (fetch every time). */
  robotsCache?: Map<string, Promise<TransportReply>>;
};

const DEFAULT_MAX_BYTES = 3_000_000; // 1 MB rejected 3 of 20 real homepages (large inline data)
const DEFAULT_TIMEOUT_MS = 10_000;
const DEFAULT_MAX_REDIRECTS = 3;

class Fail extends Error {
  constructor(readonly reason: FetchFailure, readonly status?: number) {
    super(reason);
  }
}

function parse(raw: string, unsafe: boolean): URL {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Fail("invalid_url");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Fail("invalid_url");
  if (u.username || u.password) throw new Fail("invalid_url");
  if (!unsafe && u.port !== "" && u.port !== "80" && u.port !== "443") throw new Fail("invalid_url");
  return u;
}

async function resolve(u: URL, deps: FetchDeps): Promise<string> {
  const host = u.hostname.replace(/^\[|\]$/g, "");
  let ips: string[];
  if (isIP(host)) ips = [host];
  else {
    try {
      ips = await deps.lookup(host);
    } catch {
      throw new Fail("dns_error");
    }
  }
  if (ips.length === 0) throw new Fail("dns_error");
  if (!deps.unsafeAllowLocalForTests && !ips.every(isPublicAddress)) throw new Fail("blocked_address");
  return ips[0];
}

async function get(url: URL, deps: FetchDeps, signal: AbortSignal, headers: Record<string, string>) {
  const ip = await resolve(url, deps);
  try {
    return await deps.transport({ url, ip, signal, maxBytes: deps.maxBytes ?? DEFAULT_MAX_BYTES, headers });
  } catch (e) {
    if (signal.aborted) throw new Fail("timeout");
    if (e instanceof Fail) throw e;
    throw new Fail("network_error");
  }
}

const MAX_ROBOTS_REDIRECTS = 5; // RFC 9309 section 2.3.1.2

/** One robots.txt request, following up to 5 redirects (each hop resolved and checked). More hops, or a 3xx with no usable Location, means "unavailable": a synthetic 404, like any 4xx. */
async function followRobots(start: URL, deps: FetchDeps, signal: AbortSignal, headers: Record<string, string>): Promise<TransportReply> {
  let url = start;
  for (let hop = 0; hop <= MAX_ROBOTS_REDIRECTS; hop++) {
    const res = await get(url, deps, signal, headers);
    if (res.status < 300 || res.status >= 400) return res;
    if (!res.headers.location) break;
    try {
      url = parse(new URL(res.headers.location, url).toString(), deps.unsafeAllowLocalForTests === true);
    } catch {
      break;
    }
  }
  return { status: 404, headers: {}, body: "", truncated: false };
}

/** robots.txt reply for the origin of `url`, from the run's cache when there is one. A failure is cached too (the host stays unreadable for the run), except a timeout, which is retried. */
function robotsReply(url: URL, deps: FetchDeps, signal: AbortSignal, headers: Record<string, string>): Promise<TransportReply> {
  const cache = deps.robotsCache;
  if (!cache) return followRobots(url, deps, signal, headers);
  const hit = cache.get(url.origin);
  if (hit) return hit;
  const p = followRobots(url, deps, signal, headers);
  cache.set(url.origin, p);
  p.catch((e) => {
    if (e instanceof Fail && e.reason === "timeout" && cache.get(url.origin) === p) cache.delete(url.origin);
  });
  return p;
}

/**
 * Safe page fetch for user-supplied URLs: http(s) on 80/443 only, every hop resolved and checked,
 * the vetted IP is the one connected to, robots.txt obeyed, size and time capped. Never throws.
 */
export async function fetchPage(rawUrl: string, deps: FetchDeps): Promise<FetchResult> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const unsafe = deps.unsafeAllowLocalForTests === true;
  const headers = { "user-agent": deps.userAgent, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5", "accept-language": "en,*;q=0.5" };
  const aborted = new Promise<never>((_, rej) => ctrl.signal.addEventListener("abort", () => rej(new Fail("timeout"))));
  const run = async (): Promise<FetchResult> => {
    let url = parse(rawUrl, unsafe);
    const chain: string[] = [];
    for (let hop = 0; hop <= (deps.maxRedirects ?? DEFAULT_MAX_REDIRECTS); hop++) {
      const robotsUrl = new URL("/robots.txt", url);
      const robots = await robotsReply(robotsUrl, deps, ctrl.signal, headers).catch((e) => {
        if (e instanceof Fail && (e.reason === "blocked_address" || e.reason === "timeout")) throw e;
        throw new Fail("robots_unreachable"); // a network or DNS error on robots.txt: unreadable means do not fetch (RFC 9309)
      });
      if (robots && (robots.status >= 500 || robots.status === 429)) throw new Fail("robots_unreachable"); // 5xx and 429 are unreadable; other 4xx mean no robots.txt.
      if (robots && robots.status === 200 && !robotsAllows(robots.body, deps.userAgent, url.pathname + url.search)) throw new Fail("robots_disallowed");
      const res = deps.robotsCache && url.pathname === "/robots.txt" && !url.search ? await robotsReply(url, deps, ctrl.signal, headers) : await get(url, deps, ctrl.signal, headers);
      if (res.status >= 300 && res.status < 400 && res.headers.location) {
        chain.push(url.toString());
        try {
          url = parse(new URL(res.headers.location, url).toString(), unsafe);
        } catch (e) {
          throw e instanceof Fail ? e : new Fail("invalid_url");
        }
        continue;
      }
      if (res.status < 200 || res.status >= 300) throw new Fail("http_error", res.status);
      if (res.truncated) throw new Fail("too_large");
      const type = (res.headers["content-type"] ?? "").toLowerCase();
      if (!["text/html", "application/xhtml", ...(deps.extraContentTypes ?? [])].some((t) => type.includes(t))) throw new Fail("bad_content_type");
      return { ok: true, finalUrl: url.toString(), status: res.status, html: res.body, chain, ...(res.headers["x-robots-tag"] ? { xRobotsTag: res.headers["x-robots-tag"] } : {}) };
    }
    throw new Fail("too_many_redirects");
  };
  try {
    return await Promise.race([run(), aborted]);
  } catch (e) {
    if (e instanceof Fail) return e.status === undefined ? { ok: false, reason: e.reason } : { ok: false, reason: e.reason, status: e.status };
    logFailure("fetchPage", e); // an unexpected exception (a bug), not a typed failure
    return { ok: false, reason: "network_error" };
  } finally {
    clearTimeout(timer);
  }
}
