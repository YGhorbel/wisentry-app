import type { BingPull } from "./bing/store";
import type { GscPull } from "./gsc/store";
import type { CrawlIssue, SiteCrawl } from "./types";

/**
 * Cross-channel join: one row per page, with the technical crawl next to
 * Search Console and Bing numbers. Pure: no network, no store, no model.
 * Never carries page text, only addresses and numbers.
 */

export type ChannelStats = { clicks: number; impressions: number; ctr: number; position: number };
export type CrawlSide = { status: number; noindex: boolean; inSitemap: boolean; issues: CrawlIssue[] };
export type JoinedRow = {
  /** Normalised address (see normaliseUrl). */
  url: string;
  crawl?: CrawlSide;
  gsc?: ChannelStats;
  bing?: ChannelStats;
  /** GSC plus Bing. */
  clicks: number;
  impressions: number;
};
export type JoinTotals = { urls: number; withIssues: number; errorsWithTraffic: number; clicks: number; impressions: number };
export type JoinResult = {
  rows: JoinedRow[];
  totals: JoinTotals;
  /** Which sides were given, so a caller can tell "no data" from "no match". */
  available: { crawl: boolean; gsc: boolean; bing: boolean };
};
export type JoinInput = { crawl?: SiteCrawl; gsc?: GscPull; bing?: BingPull };

const TRACKING = /^(utm_.+|gclid|fbclid|msclkid|mc_cid|mc_eid)$/i;

/**
 * Key two spellings of one page the same way: scheme and "www." dropped,
 * host lowercased, default port, fragment, tracking params and trailing
 * slash removed, query params sorted. Path case is kept. Undefined when the
 * input is not an http(s) address.
 */
export function normaliseUrl(raw: string): string | undefined {
  let u: URL;
  try { u = new URL(raw.trim()); } catch { return undefined; }
  if (u.protocol !== "http:" && u.protocol !== "https:") return undefined;
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  const port = u.port && u.port !== "80" && u.port !== "443" ? `:${u.port}` : "";
  let path = u.pathname.replace(/\/+$/, "");
  if (path === "") path = "/";
  const params = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).sort(([a], [b]) => a.localeCompare(b));
  const qs = params.length ? `?${params.map(([k, v]) => `${k}=${v}`).join("&")}` : "";
  return `${host}${port}${path === "/" ? "/" : path}${qs}`;
}

type Acc = { clicks: number; impressions: number; posWeighted: number };

function fold(rows: { key: string; clicks: number; impressions: number; position: number }[]): Map<string, ChannelStats> {
  const acc = new Map<string, Acc>();
  for (const r of rows) {
    const k = normaliseUrl(r.key);
    if (!k) continue;
    const a = acc.get(k) ?? { clicks: 0, impressions: 0, posWeighted: 0 };
    a.clicks += r.clicks;
    a.impressions += r.impressions;
    a.posWeighted += r.position * r.impressions;
    acc.set(k, a);
  }
  const out = new Map<string, ChannelStats>();
  for (const [k, a] of acc) {
    out.set(k, {
      clicks: a.clicks,
      impressions: a.impressions,
      ctr: a.impressions ? a.clicks / a.impressions : 0,
      position: a.impressions ? a.posWeighted / a.impressions : 0,
    });
  }
  return out;
}

export function joinChannels(input: JoinInput): JoinResult {
  const rows = new Map<string, JoinedRow>();
  const get = (url: string): JoinedRow => {
    let r = rows.get(url);
    if (!r) { r = { url, clicks: 0, impressions: 0 }; rows.set(url, r); }
    return r;
  };

  if (input.crawl) {
    for (const p of input.crawl.pages) {
      const k = normaliseUrl(p.url);
      if (!k) continue;
      get(k).crawl = { status: p.status, noindex: p.noindex, inSitemap: p.inSitemap, issues: [] };
    }
    for (const i of input.crawl.issues) {
      const k = normaliseUrl(i.pageUrl);
      if (!k) continue;
      const r = get(k);
      r.crawl ??= { status: 0, noindex: false, inSitemap: false, issues: [] };
      r.crawl.issues.push(i);
    }
  }
  for (const [side, src] of [["gsc", input.gsc?.pages], ["bing", input.bing?.pages]] as const) {
    if (!src) continue;
    for (const [k, s] of fold(src)) {
      const r = get(k);
      r[side] = s;
      r.clicks += s.clicks;
      r.impressions += s.impressions;
    }
  }

  const sorted = [...rows.values()].sort((a, b) => b.impressions - a.impressions || a.url.localeCompare(b.url));
  const totals: JoinTotals = { urls: sorted.length, withIssues: 0, errorsWithTraffic: 0, clicks: 0, impressions: 0 };
  for (const r of sorted) {
    totals.clicks += r.clicks;
    totals.impressions += r.impressions;
    if (r.crawl && r.crawl.issues.length) {
      totals.withIssues++;
      if (r.impressions > 0 && r.crawl.issues.some((i) => i.severity === "error")) totals.errorsWithTraffic++;
    }
  }
  return { rows: sorted, totals, available: { crawl: !!input.crawl, gsc: !!input.gsc, bing: !!input.bing } };
}
