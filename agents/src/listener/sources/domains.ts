import { readFileSync } from "node:fs";
import { z } from "zod";
import committed from "../../../config/source-domains.json";

/**
 * Committed allow-list of domain names (no URLs, no page text). Each entry has a source type and a terms status. Only
 * `internal_test_only` or `ok` entries are ever queried; `unchecked` and `blocked` never are. Every entry's per-site terms
 * check and rule R5 stay open: this is internal testing, and we never scrape a site ourselves (only Linkup search/fetch are called).
 */
export const DOMAIN_TYPES = ["forum", "review", "news", "community", "competitor"] as const;
export const TERMS = ["unchecked", "internal_test_only", "ok", "blocked"] as const;
export const MAX_DOMAINS_PER_SEARCH = 50;

const HOSTNAME = /^(?=.{3,253}$)[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/;
export const DomainEntrySchema = z.object({
  domain: z.string().regex(HOSTNAME, "domain must be a lowercase hostname (no scheme, path, port or wildcard)"),
  type: z.enum(DOMAIN_TYPES),
  terms: z.enum(TERMS),
  /** `pro_js`: fetch in pro mode with JS rendering straight away (for sites that show a bot challenge to the standard fetch). */
  fetch: z.enum(["standard", "pro_js"]).optional(),
}).strict();
export type DomainEntry = z.infer<typeof DomainEntrySchema>;
export type DomainType = (typeof DOMAIN_TYPES)[number];

/** The whole list is refused if any entry is invalid or repeated. */
export function parseDomains(raw: unknown): DomainEntry[] {
  const entries = z.array(DomainEntrySchema).parse(raw);
  const seen = new Set<string>();
  for (const e of entries) {
    if (seen.has(e.domain)) throw new Error("duplicate domain in the allow-list");
    seen.add(e.domain);
  }
  return entries;
}

/** The committed list is bundled with the code (it must exist in the built image); a path or LISTENER_DOMAINS_FILE reads another file. */
export function loadDomains(path?: string): DomainEntry[] {
  const file = path ?? (process.env.LISTENER_DOMAINS_FILE?.trim() || undefined);
  return parseDomains(file ? JSON.parse(readFileSync(file, "utf8")) : committed);
}

export const isQueryable = (e: DomainEntry): boolean => e.terms === "internal_test_only" || e.terms === "ok";

/** Domains of one type that may be queried, sorted, at most 50 (the list we send as includeDomains). */
export function queryable(entries: DomainEntry[], type: DomainType): DomainEntry[] {
  const list = entries.filter((e) => e.type === type && isQueryable(e)).sort((a, b) => a.domain.localeCompare(b.domain));
  if (list.length > MAX_DOMAINS_PER_SEARCH) throw new Error(`more than ${MAX_DOMAINS_PER_SEARCH} queryable domains of one type`);
  return list;
}

/** Blocked domains of one type: sent as excludeDomains (for example marketing subdomains of an included site). */
export function blockedDomains(entries: DomainEntry[], type: DomainType): string[] {
  return entries.filter((e) => e.type === type && e.terms === "blocked").map((e) => e.domain).sort();
}

/** The most specific entry whose domain is the URL's host or a parent of it at a dot boundary. Unsafe URLs (userinfo, other ports, non-http) match nothing. */
export function entryForUrl(entries: DomainEntry[], url: string): DomainEntry | undefined {
  if (/[\\\s]|%5c/i.test(url)) return undefined; // a backslash or space makes parsers disagree about the host
  let u: URL;
  try { u = new URL(url); } catch { return undefined; }
  if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
  if (u.username || u.password || u.port) return undefined;
  const host = u.hostname.toLowerCase();
  let best: DomainEntry | undefined;
  for (const e of entries) if ((host === e.domain || host.endsWith(`.${e.domain}`)) && (!best || e.domain.length > best.domain.length)) best = e;
  return best;
}

/** The only URL we ever send to Linkup for a search result: https + the allow-listed host + the path, with no query, fragment or credentials. */
export function safeUrl(entries: DomainEntry[], url: string): string | undefined {
  if (!entryForUrl(entries, url)) return undefined;
  const u = new URL(url);
  return `https://${u.hostname.toLowerCase()}${u.pathname}`;
}
