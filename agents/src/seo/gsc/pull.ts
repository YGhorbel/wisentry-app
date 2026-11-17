import { getAccessToken, type GscConfig, type GscTransport } from "./auth";
import { inspectUrl, listSitemaps, searchAnalytics, type UrlInspection } from "./client";
import type { GscStore } from "./store";

const DAY = 86_400_000;
const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Search Console data lags about two days, so the range ends two days before `now`. */
export function dateRange(now: Date, days: number): { startDate: string; endDate: string } {
  const end = new Date(now.getTime() - 2 * DAY);
  return { startDate: ymd(new Date(end.getTime() - (days - 1) * DAY)), endDate: ymd(end) };
}

export type PullInput = {
  config: GscConfig; transport: GscTransport; store: GscStore; projectId: string; siteUrl: string; now?: Date; days?: number;
  /** URL Inspection is quota-limited (2000 a day per property), so it runs only for URLs the caller names. */
  inspectUrls?: string[];
};
export type PullResult =
  | { status: "not_configured"; reason: string }
  | { status: "error"; message: string }
  | { status: "ok"; id: string; queries: number; pages: number; sitemaps: number; inspections: number; inspectionErrors: number };

/** Never throws: a missing key or a Google failure comes back as a status. Messages hold no token, key or response body. */
export async function pullGsc(i: PullInput): Promise<PullResult> {
  if (!i.config.configured) return { status: "not_configured", reason: i.config.reason };
  const now = i.now ?? new Date();
  const range = dateRange(now, i.days ?? 28);
  try {
    const token = await getAccessToken(i.config.key, i.transport);
    const q = { siteUrl: i.siteUrl, ...range };
    const queries = await searchAnalytics(i.transport, token, { ...q, dimension: "query" });
    const pages = await searchAnalytics(i.transport, token, { ...q, dimension: "page" });
    const sitemaps = await listSitemaps(i.transport, token, i.siteUrl);
    const inspections: UrlInspection[] = [];
    let inspectionErrors = 0;
    for (const url of i.inspectUrls ?? []) {
      try {
        inspections.push(await inspectUrl(i.transport, token, i.siteUrl, url));
      } catch {
        inspectionErrors++;
      }
    }
    const id = await i.store.save(i.projectId, { siteUrl: i.siteUrl, ...range, pulledAt: now.toISOString(), queries, pages, sitemaps, inspections });
    return { status: "ok", id, queries: queries.length, pages: pages.length, sitemaps: sitemaps.length, inspections: inspections.length, inspectionErrors };
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : "Search Console pull failed" };
  }
}
