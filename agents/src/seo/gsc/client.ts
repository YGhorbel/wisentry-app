import { z } from "zod";
import type { GscTransport } from "./auth";

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const searchQuery = z.object({
  siteUrl: z.string().min(1).max(300),
  dimension: z.enum(["query", "page"]),
  startDate: date,
  endDate: date,
  /** Rows per request (the API allows up to 25000). */
  rowLimit: z.number().int().min(1).max(25000).default(1000),
  /** Stop paging after this many rows in total. */
  maxRows: z.number().int().min(1).max(100000).default(5000),
});
export type SearchQuery = z.input<typeof searchQuery>;

export type SearchRow = { key: string; clicks: number; impressions: number; ctr: number; position: number };
export type SitemapInfo = { path: string; lastSubmitted?: string; lastDownloaded?: string; isPending: boolean; warnings: number; errors: number; submitted: number; indexed: number };
export type UrlInspection = {
  url: string; verdict: string; coverageState?: string; robotsTxtState?: string; indexingState?: string; pageFetchState?: string;
  lastCrawlTime?: string; googleCanonical?: string; userCanonical?: string;
};

const rowSchema = z.object({ keys: z.array(z.string()).min(1), clicks: z.number(), impressions: z.number(), ctr: z.number(), position: z.number() });
const rowsResponse = z.object({ rows: z.array(rowSchema).default([]) });
const count = z.coerce.number().int().nonnegative().default(0);
const sitemapsResponse = z.object({
  sitemap: z.array(z.object({
    path: z.string(), lastSubmitted: z.string().optional(), lastDownloaded: z.string().optional(), isPending: z.boolean().default(false),
    warnings: count, errors: count, contents: z.array(z.object({ submitted: count, indexed: count })).default([]),
  })).default([]),
});
const idx = z.object({
  verdict: z.string().default("UNKNOWN"), coverageState: z.string().optional(), robotsTxtState: z.string().optional(), indexingState: z.string().optional(),
  pageFetchState: z.string().optional(), lastCrawlTime: z.string().optional(), googleCanonical: z.string().optional(), userCanonical: z.string().optional(),
});
const inspectResponse = z.object({ inspectionResult: z.object({ indexStatusResult: idx.optional() }).default({}) });

/** A non-2xx Search Console answer. The message holds only the status; the body can name the site or the account. */
export class GscHttpError extends Error {
  constructor(readonly status: number) { super(`Search Console request failed (status ${status})`); }
}

async function call(transport: GscTransport, token: string, method: "GET" | "POST", url: string, body?: unknown): Promise<unknown> {
  const res = await transport({
    url, method, body: body === undefined ? undefined : JSON.stringify(body),
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
  });
  // Only the status is reported: the body can name the site or the account.
  if (res.status < 200 || res.status >= 300) throw new GscHttpError(res.status);
  try {
    return JSON.parse(res.body);
  } catch {
    throw new Error("Search Console response was not JSON");
  }
}

const sitePath = (siteUrl: string) => `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(siteUrl)}`;

export async function searchAnalytics(transport: GscTransport, token: string, input: SearchQuery): Promise<SearchRow[]> {
  const q = searchQuery.parse(input);
  const out: SearchRow[] = [];
  for (let startRow = 0; out.length < q.maxRows; startRow += q.rowLimit) {
    const raw = await call(transport, token, "POST", `${sitePath(q.siteUrl)}/searchAnalytics/query`, {
      startDate: q.startDate, endDate: q.endDate, dimensions: [q.dimension], rowLimit: q.rowLimit, startRow,
    });
    const { rows } = rowsResponse.parse(raw);
    for (const r of rows) out.push({ key: r.keys[0], clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position });
    if (rows.length < q.rowLimit) break;
  }
  return out.slice(0, q.maxRows);
}

const sitesResponse = z.object({ siteEntry: z.array(z.object({ siteUrl: z.string().min(1), permissionLevel: z.string().default("") })).default([]) });
export type SiteEntry = { siteUrl: string; permissionLevel: string };

/** The properties the service account can see (GET /sites). Includes unverified entries; callers filter on permissionLevel. */
export async function listSites(transport: GscTransport, token: string): Promise<SiteEntry[]> {
  return sitesResponse.parse(await call(transport, token, "GET", "https://www.googleapis.com/webmasters/v3/sites")).siteEntry;
}

export async function listSitemaps(transport: GscTransport, token: string, siteUrl: string): Promise<SitemapInfo[]> {
  const { sitemap } = sitemapsResponse.parse(await call(transport, token, "GET", `${sitePath(siteUrl)}/sitemaps`));
  return sitemap.map((s) => ({
    path: s.path, lastSubmitted: s.lastSubmitted, lastDownloaded: s.lastDownloaded, isPending: s.isPending, warnings: s.warnings, errors: s.errors,
    submitted: s.contents.reduce((n, c) => n + c.submitted, 0), indexed: s.contents.reduce((n, c) => n + c.indexed, 0),
  }));
}

export async function inspectUrl(transport: GscTransport, token: string, siteUrl: string, url: string): Promise<UrlInspection> {
  const raw = await call(transport, token, "POST", "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", { inspectionUrl: url, siteUrl });
  const status = inspectResponse.parse(raw).inspectionResult.indexStatusResult;
  const out: UrlInspection = { url, verdict: status?.verdict ?? "UNKNOWN" };
  for (const k of ["coverageState", "robotsTxtState", "indexingState", "pageFetchState", "lastCrawlTime", "googleCanonical", "userCanonical"] as const) {
    if (status?.[k] !== undefined) out[k] = status[k];
  }
  return out;
}
