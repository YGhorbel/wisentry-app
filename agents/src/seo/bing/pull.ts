import type { BingConfig, BingTransport } from "./auth";
import { linkCounts, listSitemaps, pageStats, queryStats } from "./client";
import type { BingStore } from "./store";

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Bing data lags about a day or two; the range ends two days before `now`, like the Search Console pull. */
export function dateRange(now: Date, days: number): { startDate: string; endDate: string } {
  const end = new Date(now.getTime() - 2 * DAY);
  return { startDate: ymd(new Date(end.getTime() - (days - 1) * DAY)), endDate: ymd(end) };
}

export type PullInput = { config: BingConfig; transport: BingTransport; store: BingStore; projectId: string; siteUrl: string; now?: Date; days?: number };
export type PullResult =
  | { status: "not_configured"; reason: string }
  | { status: "error"; message: string }
  | { status: "ok"; id: string; queries: number; pages: number; sitemaps: number; linkCounts: "ok" | "no_data"; linkPages: number };

/** Never throws: a missing key or a Bing failure comes back as a status. Messages hold no key and no response body. */
export async function pullBing(i: PullInput): Promise<PullResult> {
  if (!i.config.configured) return { status: "not_configured", reason: i.config.reason };
  const now = i.now ?? new Date();
  const range = dateRange(now, i.days ?? 28);
  const key = i.config.apiKey;
  try {
    const queries = await queryStats(i.transport, key, i.siteUrl, range.startDate, range.endDate);
    const pages = await pageStats(i.transport, key, i.siteUrl, range.startDate, range.endDate);
    const sitemaps = await listSitemaps(i.transport, key, i.siteUrl);
    // linkCounts never throws; anything but real rows is no_data and nothing is stored for it (founder rule B10).
    const links = await linkCounts(i.transport, key, i.siteUrl);
    const linkRows = links.status === "ok" ? links.pages : [];
    const id = await i.store.save(i.projectId, { siteUrl: i.siteUrl, ...range, pulledAt: now.toISOString(), queries, pages, sitemaps, ...(linkRows.length ? { linkCounts: linkRows } : {}) });
    return { status: "ok", id, queries: queries.length, pages: pages.length, sitemaps: sitemaps.length, linkCounts: linkRows.length ? "ok" : "no_data", linkPages: linkRows.length };
  } catch (e) {
    // Only our own "Bing ..." messages pass through; anything else (a transport error can carry the URL, key included) becomes a fixed text.
    const m = e instanceof Error ? e.message : "";
    return { status: "error", message: m.startsWith("Bing ") ? m : "Bing pull failed" };
  }
}
