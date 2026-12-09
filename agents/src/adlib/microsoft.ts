import { z } from "zod";
import { SourceError } from "../listener/sources/types";
import { jsonClient, todayUtc, type Clock } from "./http";
import {
  AdQuerySchema, cleanAdText, collect, toDay,
  type AdCallOpts, type AdLibraryAdapter, type AdQueryInput, type AdSearchResult, type JsonTransport, type RawRecord,
} from "./types";

/**
 * Microsoft Ads Library public API (#226): free, no sign-in, EEA ads only. The list call finds ads; AdDetails (dates, countries) is
 * returned only for a single ad, so each ad gets one throttled detail call, capped by `maxAds`. Field names come from #226 and are not
 * checked against a live response: the probe is a separate approved step. No default transport exists here.
 */
export const MS_HOST = "https://adlibrary.api.bingads.microsoft.com/api/v1/";
const DEFAULT_MAX_ADS = 20;
const MAX_ADS = 50;
const DEFAULT_INTERVAL_MS = 2000;

const id = z.union([z.string().min(1).max(100), z.number().int().nonnegative()]).transform(String);
const ListAd = z.looseObject({ AdId: id });
const ListBody = z.union([z.array(ListAd), z.looseObject({ value: z.array(ListAd) })]).transform((b) => (Array.isArray(b) ? b : b.value));
const Detail = z.looseObject({
  AdId: id.optional(),
  AdvertiserName: z.unknown().optional(),
  Title: z.unknown().optional(),
  Description: z.unknown().optional(),
  AdDetails: z.looseObject({
    StartDate: z.unknown().optional(),
    EndDate: z.unknown().optional(),
    ImpressionsByCountry: z.array(z.looseObject({ CountryCode: z.unknown() })).optional(),
  }).nullish(),
});

export type MicrosoftOpts = Clock & {
  transport: JsonTransport;
  /** The day a still-running ad is counted up to; defaults to today (UTC). */
  asOf?: string;
  minIntervalMs?: number;
  maxAds?: number;
};

/** One detail body to a raw record; region falls back to the query's countries when the API reports none. */
export function mapMicrosoftAd(adId: string, body: z.output<typeof Detail>, queryRegions: string[], asOf: string): RawRecord {
  const d = body.AdDetails ?? {};
  const end = toDay(d.EndDate);
  const countries = (d.ImpressionsByCountry ?? []).map((c) => c.CountryCode).filter((c): c is string => typeof c === "string");
  return {
    library: "microsoft",
    adId,
    advertiser: cleanAdText(body.AdvertiserName) ?? "",
    hook: cleanAdText(body.Title),
    offer: cleanAdText(body.Description),
    firstSeen: d.StartDate,
    lastSeen: end ?? asOf,
    stillRunning: !end,
    region: d.ImpressionsByCountry ? countries : queryRegions,
    sourceUrl: `${MS_HOST}Ads/${encodeURIComponent(adId)}`,
  };
}

export function createMicrosoftAdLibrary(opts: MicrosoftOpts): AdLibraryAdapter {
  const getJson = jsonClient(opts.transport, opts.minIntervalMs ?? DEFAULT_INTERVAL_MS, opts);
  const maxAds = Math.min(Math.max(1, opts.maxAds ?? DEFAULT_MAX_ADS), MAX_ADS);
  const headers = { accept: "application/json" };
  return {
    id: "adlib:microsoft",
    library: "microsoft",
    paid: false,
    async search(input: AdQueryInput, call: AdCallOpts = {}): Promise<AdSearchResult> {
      const q = AdQuerySchema.parse(input);
      const asOf = toDay(opts.asOf) ?? todayUtc();
      const params = new URLSearchParams({ searchText: q.advertiser, countryCodes: q.regions.join(",") });
      if (q.fromDate) params.set("startDate", q.fromDate);
      const list = ListBody.safeParse(await getJson(`${MS_HOST}Ads?${params}`, headers, call.signal));
      if (!list.success) throw new SourceError("bad_request");
      const ids = [...new Set(list.data.map((a) => a.AdId))];
      const raws: RawRecord[] = [];
      let badDetail = 0;
      for (const adId of ids.slice(0, maxAds)) {
        const body = Detail.safeParse(await getJson(`${MS_HOST}Ads/${encodeURIComponent(adId)}?$expand=AdDetails`, headers, call.signal));
        if (body.success) raws.push(mapMicrosoftAd(adId, body.data, q.regions, asOf));
        else badDetail++;
      }
      const counts: Record<string, number> = { listed: ids.length };
      if (ids.length > maxAds) counts.capped = ids.length - maxAds;
      if (badDetail) counts.dropped_bad_shape = badDetail;
      return collect(raws, counts);
    },
  };
}
