import { ADLIB_LIVE_WIRED, adLibraryConfigured } from "../adlib/config";
import { AD_LIBRARIES, type AdLibrary } from "../adlib/types";
import type { Env, RegistryEntry } from "./schema";

/**
 * Queue 6 (founder decision 2026-11-19, #178, #226): one `source` entry per ad library, internal_test_only, undated (never ok until the
 * advisor review), every class. Off in every env while `ADLIB_LIVE_WIRED` is false. `index.ts` turns these into entries.
 */
type AdLibEntry = Pick<RegistryEntry, "id" | "name" | "description" | "risk" | "envNames" | "hosts" | "note" | "terms" | "classes"> & {
  enabled: (env: Env) => boolean;
};

const EEA = "commercial ads served in the EU/EEA only (#178)";
const META: Record<AdLibrary, Omit<AdLibEntry, "id" | "terms" | "classes" | "enabled">> = {
  microsoft: {
    name: "Microsoft Ads Library",
    description: "Reads advertisers' ads, their dates and countries from the Microsoft Ads Library public API.",
    risk: ["read_public", "read_untrusted_text"], envNames: ["ADLIB_SOURCES"], hosts: ["adlibrary.api.bingads.microsoft.com"],
    note: `${EEA}; free, no key; response shape unverified until the approved probe`,
  },
  meta: {
    name: "Meta Ad Library",
    description: "Would read advertisers' ads and delivery dates from the Meta Ad Library API (ads_archive).",
    risk: ["read_public", "read_untrusted_text"], envNames: ["ADLIB_SOURCES", "META_AD_LIBRARY_TOKEN"], hosts: [],
    note: `${EEA}; would call graph.facebook.com, on the R5 list, so refused in code until the founder approves an exception`,
  },
  google: {
    name: "Google Ads Transparency Center",
    description: "Reads advertisers' creatives, regions and first and last shown days from the BigQuery public dataset.",
    risk: ["read_public", "read_untrusted_text", "paid_call"], envNames: ["ADLIB_SOURCES", "ADLIB_GOOGLE_BQ_PROJECT"], hosts: ["bigquery.googleapis.com"],
    note: `${EEA}; BigQuery bills our project; schema, terms and cost unread`,
  },
};

export function adLibraryEntries(): AdLibEntry[] {
  return AD_LIBRARIES.map((lib) => ({
    id: `adlib:${lib}`, ...META[lib], terms: "internal_test_only", classes: "all",
    enabled: (env: Env) => ADLIB_LIVE_WIRED && adLibraryConfigured(lib, env),
  }));
}
