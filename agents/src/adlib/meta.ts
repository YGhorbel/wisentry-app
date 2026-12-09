import { z } from "zod";
import { isBannedHost } from "../feeds/manifest";
import {
  AdLibraryRefused, AdQuerySchema, cleanAdText, collect, toDay,
  type AdLibraryAdapter, type AdQueryInput, type AdSearchResult, type JsonTransport, type RawRecord,
} from "./types";

/**
 * Meta Ad Library API (Graph `ads_archive`, #226). It needs the founder's identity-checked token, and its host `graph.facebook.com` is on
 * the R5 list we never read. So the request builder and the mapper are pure and tested on fixtures, and the adapter refuses: without a
 * token (`not_configured`) and, with one, before any call (`host_banned`) until the founder approves an official-API exception.
 * The token goes in a header, never a URL; `ad_snapshot_url` carries the token, so it is never kept.
 */
export const META_GRAPH_URL = "https://graph.facebook.com/v21.0/ads_archive";
const FIELDS = [
  "id", "page_id", "page_name", "ad_creative_bodies", "ad_creative_link_titles", "ad_creative_link_descriptions",
  "ad_delivery_start_time", "ad_delivery_stop_time",
];
const PAGE_LIMIT = 50;

export function metaArchiveRequest(input: AdQueryInput, token: string): { url: string; headers: Record<string, string> } {
  const q = AdQuerySchema.parse(input);
  const params = new URLSearchParams({
    search_terms: q.advertiser,
    ad_reached_countries: JSON.stringify(q.regions),
    ad_type: "ALL",
    ad_active_status: "ALL",
    fields: FIELDS.join(","),
    limit: String(PAGE_LIMIT),
  });
  if (q.fromDate) params.set("ad_delivery_date_min", q.fromDate);
  return { url: `${META_GRAPH_URL}?${params}`, headers: { accept: "application/json", authorization: `Bearer ${token}` } };
}

const texts = z.array(z.unknown()).optional().transform((a) => (a ?? []).map(cleanAdText).filter((t): t is string => !!t));
const ArchivedAd = z.looseObject({
  id: z.union([z.string().min(1).max(100), z.number().int().nonnegative()]).transform(String),
  page_name: z.unknown().optional(),
  ad_creative_bodies: texts,
  ad_creative_link_titles: texts,
  ad_creative_link_descriptions: texts,
  ad_delivery_start_time: z.unknown().optional(),
  ad_delivery_stop_time: z.unknown().optional(),
});
const ArchivePage = z.looseObject({ data: z.array(ArchivedAd) });

/** One `ads_archive` page to records. Region is the queried countries (Meta returns ads that reached at least one of them). */
export function mapMetaPage(body: unknown, queryRegions: string[], asOf: string): AdSearchResult {
  const page = ArchivePage.parse(body);
  const raws: RawRecord[] = page.data.map((ad) => {
    const end = toDay(ad.ad_delivery_stop_time);
    const offer = [...new Set([...ad.ad_creative_link_titles, ...ad.ad_creative_link_descriptions])].join(" · ");
    return {
      library: "meta",
      adId: ad.id,
      advertiser: cleanAdText(ad.page_name) ?? "",
      hook: ad.ad_creative_bodies[0] ?? ad.ad_creative_link_titles[0] ?? null,
      offer: cleanAdText(offer),
      firstSeen: ad.ad_delivery_start_time,
      lastSeen: end ?? asOf,
      stillRunning: !end,
      region: queryRegions,
      sourceUrl: `https://www.facebook.com/ads/library/?id=${encodeURIComponent(ad.id)}`,
    };
  });
  return collect(raws, { listed: raws.length });
}

export type MetaOpts = { transport: JsonTransport; token?: string };

export function createMetaAdLibrary(opts: MetaOpts): AdLibraryAdapter {
  const token = opts.token?.trim();
  if (!token) throw new AdLibraryRefused("not_configured");
  return {
    id: "adlib:meta",
    library: "meta",
    paid: false,
    async search(input: AdQueryInput): Promise<AdSearchResult> {
      const req = metaArchiveRequest(input, token);
      // R5: the official Graph host is still on the banned list. Lifting this is a founder decision, not a code change here.
      if (isBannedHost(req.url)) throw new AdLibraryRefused("host_banned");
      throw new AdLibraryRefused("not_wired");
    },
  };
}
