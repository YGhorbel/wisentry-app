import { z } from "zod";
import type { BingTransport } from "./auth";

/**
 * JSON endpoints: GET https://ssl.bing.com/webmaster/api.svc/json/<Method>?apikey=<key>&siteUrl=<site>
 * Methods used: GetQueryStats, GetPageStats, GetFeeds (sitemaps and feeds).
 * Reference: https://learn.microsoft.com/en-us/dotnet/api/microsoft.bing.webmaster.api.interfaces.iwebmasterapi
 * Confirmed from the docs: the JSON body wraps the result as {"d": ...}; QueryStats has Query, Clicks, Impressions,
 * AvgClickPosition, AvgImpressionPosition and Date; dates use the "/Date(<epoch ms>)/" form.
 * UNCONFIRMED (no live call has been made): that GetPageStats puts the page URL in `Query`; that -1 means "no value" for a position;
 * the exact Feed fields (Url, Type, Status, LastCrawled, UrlCount); and that the stats come as one row per day for about six months.
 * Every field except the key ones is optional here, so a shape difference degrades to zeros instead of failing the pull.
 */
export const BING_BASE = "https://ssl.bing.com/webmaster/api.svc/json";

export type BingRow = { key: string; clicks: number; impressions: number; ctr: number; position: number };
export type BingSitemap = { url: string; type?: string; status?: string; lastCrawled?: string; urlCount: number };

const num = z.number().catch(0);
const msDate = z.string().regex(/^\/Date\((-?\d+)(?:[+-]\d{4})?\)\/$/);
const statRow = z.object({
  Query: z.string().min(1), Clicks: num, Impressions: num, AvgImpressionPosition: num, Date: msDate,
});
const feedRow = z.object({
  Url: z.string().min(1), Type: z.string().optional(), Status: z.string().optional(), LastCrawled: msDate.optional(), UrlCount: z.coerce.number().int().nonnegative().catch(0),
});

export function parseMsDate(s: string): Date | undefined {
  const m = /^\/Date\((-?\d+)/.exec(s);
  return m ? new Date(Number(m[1])) : undefined;
}

async function call(transport: BingTransport, apiKey: string, method: string, siteUrl: string): Promise<unknown[]> {
  const url = `${BING_BASE}/${method}?apikey=${encodeURIComponent(apiKey)}&siteUrl=${encodeURIComponent(siteUrl)}`;
  const res = await transport({ url, method: "GET", headers: { accept: "application/json" } });
  // The body can echo the request, key included, so only the status is reported.
  if (res.status !== 200) throw new Error(`Bing request failed (status ${res.status})`);
  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    throw new Error("Bing response was not JSON");
  }
  const d = (json as { d?: unknown } | null)?.d;
  if (!Array.isArray(d)) throw new Error("Bing response had no data array");
  return d;
}

/** Daily rows inside [startDate, endDate] (UTC days, inclusive) are summed per key; position is weighted by impressions, 0 when Bing gave none. */
export function aggregate(rows: unknown[], startDate: string, endDate: string): BingRow[] {
  const acc = new Map<string, { clicks: number; imp: number; posW: number; posImp: number }>();
  const end = Date.parse(`${endDate}T23:59:59.999Z`);
  const start = Date.parse(`${startDate}T00:00:00Z`);
  for (const raw of rows) {
    const p = statRow.safeParse(raw);
    if (!p.success) continue;
    const at = parseMsDate(p.data.Date)?.getTime();
    if (at === undefined || at < start || at > end) continue;
    const a = acc.get(p.data.Query) ?? { clicks: 0, imp: 0, posW: 0, posImp: 0 };
    a.clicks += Math.max(0, p.data.Clicks);
    a.imp += Math.max(0, p.data.Impressions);
    if (p.data.AvgImpressionPosition >= 0 && p.data.Impressions > 0) {
      a.posW += p.data.AvgImpressionPosition * p.data.Impressions;
      a.posImp += p.data.Impressions;
    }
    acc.set(p.data.Query, a);
  }
  return [...acc].map(([key, a]) => ({ key, clicks: a.clicks, impressions: a.imp, ctr: a.imp ? a.clicks / a.imp : 0, position: a.posImp ? a.posW / a.posImp : 0 }))
    .sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions);
}

export async function queryStats(t: BingTransport, apiKey: string, siteUrl: string, startDate: string, endDate: string): Promise<BingRow[]> {
  return aggregate(await call(t, apiKey, "GetQueryStats", siteUrl), startDate, endDate);
}
export async function pageStats(t: BingTransport, apiKey: string, siteUrl: string, startDate: string, endDate: string): Promise<BingRow[]> {
  return aggregate(await call(t, apiKey, "GetPageStats", siteUrl), startDate, endDate);
}

export async function listSitemaps(t: BingTransport, apiKey: string, siteUrl: string): Promise<BingSitemap[]> {
  const out: BingSitemap[] = [];
  for (const raw of await call(t, apiKey, "GetFeeds", siteUrl)) {
    const p = feedRow.safeParse(raw);
    if (!p.success) continue;
    const last = p.data.LastCrawled ? parseMsDate(p.data.LastCrawled)?.toISOString() : undefined;
    out.push({ url: p.data.Url, ...(p.data.Type ? { type: p.data.Type } : {}), ...(p.data.Status ? { status: p.data.Status } : {}), ...(last ? { lastCrawled: last } : {}), urlCount: p.data.UrlCount });
  }
  return out;
}
