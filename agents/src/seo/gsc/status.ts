import { getAccessToken, type GscConfig, type GscTransport } from "./auth";
import { GscHttpError, searchAnalytics } from "./client";
import { dateRange } from "./pull";

export type GscConnectionInput = {
  config: GscConfig; transport: GscTransport; siteUrl: string; now?: Date;
  /** Days in the one query's window (Search Console lags about two days). */
  days?: number;
  /** Rows asked for in the one query; the check never pages. */
  rowLimit?: number;
};
export type GscConnection =
  | { status: "not_configured"; reason: string }
  | { status: "connected"; rows: number }
  | { status: "property_not_accessible" }
  | { status: "error"; message: string };

/** Our own error texts carry a status code only, so they may pass through; anything else (a network error) is replaced. */
const KNOWN = /^(Google token request failed|Search Console request failed) \(status \d{3}\)$|^(Google token response|Search Console response) [a-z ]+$/;

/**
 * Is Search Console really connected? With no key: "not_configured" and no call. Otherwise it signs in with the service-account key on the
 * read-only scope and runs one Search Analytics query (dimension query, one page, no paging): "connected" with the row count, a 403
 * "property_not_accessible", anything else "error" with a status only. Never throws; results hold no token, key, email, site or query text.
 */
export async function checkGscConnection(i: GscConnectionInput): Promise<GscConnection> {
  if (!i.config.configured) return { status: "not_configured", reason: i.config.reason };
  const rowLimit = i.rowLimit ?? 1000;
  try {
    const token = await getAccessToken(i.config.key, i.transport);
    const range = dateRange(i.now ?? new Date(), i.days ?? 28);
    const rows = await searchAnalytics(i.transport, token, { siteUrl: i.siteUrl, dimension: "query", ...range, rowLimit, maxRows: rowLimit });
    return { status: "connected", rows: rows.length };
  } catch (e) {
    if (e instanceof GscHttpError && e.status === 403) return { status: "property_not_accessible" };
    return { status: "error", message: e instanceof Error && KNOWN.test(e.message) ? e.message : "Search Console check failed" };
  }
}
