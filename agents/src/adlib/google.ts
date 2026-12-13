import { z } from "zod";
import { BudgetRefused, SourceError } from "../listener/sources/types";
import {
  AdQuerySchema, cleanAdText, collect, isEea, toDay,
  type AdCallOpts, type AdLibraryAdapter, type AdQueryInput, type AdSearchResult, type RawRecord,
} from "./types";

/**
 * Google Ads Transparency Center through its BigQuery public dataset (#226), the only official bulk route (the web page has no API and is
 * never scraped). A query is billed to our project, so the adapter is paid: each call is quoted through `opts.pay` first. The table holds
 * no creative text, so hook and offer are null. Column names follow #226 and are not verified; the founder reads the schema, terms and
 * cost in a signed-in console before any live query. No default query runner exists here.
 */
export const GOOGLE_TABLE = "bigquery-public-data.google_ads_transparency_center.creative_stats";
const SOURCE_HOST = "adstransparency.google.com";
const DEFAULT_MAX_ROWS = 50;
const MAX_ROWS = 200;

/** Runs parameterised SQL and returns the rows. User text only ever travels in `params`. */
export type QueryRunner = (sql: string, params: Record<string, unknown>, signal?: AbortSignal) => Promise<unknown>;

const RegionStat = z.looseObject({ region_code: z.string(), first_shown: z.unknown().optional(), last_shown: z.unknown().optional() });
const Row = z.looseObject({
  creative_id: z.string().min(1).max(200),
  advertiser_disclosed_name: z.unknown().optional(),
  creative_page_url: z.unknown().optional(),
  region_stats: z.array(RegionStat),
});

/** The SQL is built from fixed fragments only; it never contains the advertiser text, a region or a date. */
export function googleSql(withFromDate: boolean): string {
  return [
    "SELECT advertiser_id, creative_id, advertiser_disclosed_name, creative_page_url, region_stats",
    `FROM \`${GOOGLE_TABLE}\``,
    "WHERE STRPOS(LOWER(advertiser_disclosed_name), LOWER(@advertiser)) > 0",
    "AND EXISTS (SELECT 1 FROM UNNEST(region_stats) AS r WHERE r.region_code IN UNNEST(@regions)" +
      (withFromDate ? " AND r.last_shown >= DATE(@fromDate))" : ")"),
    "LIMIT @limit",
  ].join("\n");
}

const onSourceHost = (v: unknown): string => {
  if (typeof v !== "string") return "";
  try {
    return new URL(v).hostname === SOURCE_HOST ? v : "";
  } catch {
    return "";
  }
};

/** One row to a raw record over its EEA regions: first seen is the earliest EEA day, last seen the latest. */
export function mapGoogleRow(row: z.output<typeof Row>): RawRecord {
  const eea = row.region_stats.filter((r) => isEea(r.region_code));
  const firsts = eea.map((r) => toDay(r.first_shown)).filter((d): d is string => !!d).sort();
  const lasts = eea.map((r) => toDay(r.last_shown)).filter((d): d is string => !!d).sort();
  return {
    library: "google",
    adId: row.creative_id,
    advertiser: cleanAdText(row.advertiser_disclosed_name) ?? "",
    hook: null,
    offer: null,
    firstSeen: firsts[0],
    lastSeen: lasts.at(-1),
    // The dataset is a periodic snapshot with no "still running" flag; a recent last day is a hint only, so it is not claimed.
    stillRunning: false,
    region: eea.map((r) => r.region_code),
    sourceUrl: onSourceHost(row.creative_page_url),
  };
}

export type GoogleOpts = {
  runQuery: QueryRunner;
  /** The quote passed to `pay` per query. Required: the cost is not read yet, so there is no default price. */
  estimateUsd: number;
  maxRows?: number;
};

export function createGoogleAdLibrary(opts: GoogleOpts): AdLibraryAdapter {
  const estimateUsd = z.number().positive().finite().parse(opts.estimateUsd);
  const limit = Math.min(Math.max(1, opts.maxRows ?? DEFAULT_MAX_ROWS), MAX_ROWS);
  return {
    id: "adlib:google",
    library: "google",
    paid: true,
    async search(input: AdQueryInput, call: AdCallOpts = {}): Promise<AdSearchResult> {
      const q = AdQuerySchema.parse(input);
      if (call.signal?.aborted) throw new SourceError("transient");
      if (!call.pay || !call.pay(estimateUsd, "bigquery_query")) throw new BudgetRefused();
      const params: Record<string, unknown> = { advertiser: q.advertiser, regions: q.regions, limit };
      if (q.fromDate) params.fromDate = q.fromDate;
      let rows: unknown;
      try {
        rows = await opts.runQuery(googleSql(!!q.fromDate), params, call.signal);
      } catch {
        throw new SourceError("transient");
      }
      if (!Array.isArray(rows)) throw new SourceError("bad_request");
      const raws: RawRecord[] = [];
      let bad = 0;
      for (const r of rows) {
        const row = Row.safeParse(r);
        if (row.success) raws.push(mapGoogleRow(row.data));
        else bad++;
      }
      const counts: Record<string, number> = { listed: rows.length };
      if (bad) counts.dropped_bad_shape = bad;
      return collect(raws, counts);
    },
  };
}
