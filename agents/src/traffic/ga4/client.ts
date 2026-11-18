import { z } from "zod";
import type { GscTransport } from "../../seo/gsc/auth";
import { classifyReferral, type ReferralRow } from "../classify";
import type { ReferrerEntry } from "../sources";

/** A14 GA4 Data API: sessions per day, landing page and session source, for AI assistant sources only. Counts, nothing else. */
export type DateWindow = { startDate: string; endDate: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Completed days only: yesterday back to seven days ago (UTC). Re-pulling this window each run refreshes late-arriving data. */
export function dateWindow(now: Date = new Date()): DateWindow {
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 1));
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() - 7));
  return { startDate: iso(start), endDate: iso(end) };
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

export function sourcePattern(list: readonly ReferrerEntry[]): string {
  const hosts = list.flatMap((e) => e.hosts).map(esc);
  const utms = list.flatMap((e) => e.utmSources).map(esc);
  const parts = [...(hosts.length ? [`(?:.*\\.)?(?:${hosts.join("|")})`] : []), ...utms];
  return parts.join("|");
}

export function buildReportBody(w: DateWindow, list: readonly ReferrerEntry[], offset: number, limit = 10000) {
  return {
    dateRanges: [{ startDate: w.startDate, endDate: w.endDate }],
    dimensions: [{ name: "date" }, { name: "landingPage" }, { name: "sessionSource" }],
    metrics: [{ name: "sessions" }],
    dimensionFilter: { filter: { fieldName: "sessionSource", stringFilter: { matchType: "FULL_REGEXP", value: sourcePattern(list), caseSensitive: false } } },
    limit, offset, keepEmptyRows: false,
  };
}

const rawRow = z.object({ dimensionValues: z.array(z.object({ value: z.string() })).length(3), metricValues: z.array(z.object({ value: z.string() })).min(1) });
export type RawRow = z.infer<typeof rawRow>;
const response = z.object({
  rows: z.array(rawRow).default([]),
  rowCount: z.number().int().nonnegative().optional(),
  metadata: z.object({ subjectToThresholding: z.boolean().optional(), dataLossFromOtherRow: z.boolean().optional() }).default({}),
});

export type ReportResult = { rows: RawRow[]; subjectToThresholding: boolean; dataLossFromOtherRow: boolean };

/** POST properties/{id}:runReport, paged. Only the HTTP status is reported on failure: the body can name the property or account. */
export async function runReport(transport: GscTransport, token: string, propertyId: string, w: DateWindow, list: readonly ReferrerEntry[], pageSize = 10000): Promise<ReportResult> {
  if (!/^\d{1,20}$/.test(propertyId)) throw new Error("GA4 property id is invalid");
  const rows: RawRow[] = [];
  let thresholded = false;
  let other = false;
  for (let offset = 0; ; offset += pageSize) {
    const res = await transport({
      url: `https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, method: "POST",
      headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
      body: JSON.stringify(buildReportBody(w, list, offset, pageSize)),
    });
    if (res.status < 200 || res.status >= 300) throw new Error(`GA4 request failed (status ${res.status})`);
    let json: unknown;
    try { json = JSON.parse(res.body); } catch { throw new Error("GA4 response was not JSON"); }
    const parsed = response.safeParse(json);
    if (!parsed.success) throw new Error("GA4 response had an unexpected shape");
    rows.push(...parsed.data.rows);
    thresholded ||= parsed.data.metadata.subjectToThresholding === true;
    other ||= parsed.data.metadata.dataLossFromOtherRow === true;
    if (parsed.data.rows.length === 0 || rows.length >= (parsed.data.rowCount ?? 0)) break;
  }
  return { rows, subjectToThresholding: thresholded, dataLossFromOtherRow: other };
}

/** Rows to the A14 contract. Sources that match no listed assistant are dropped; the query string of a landing page is dropped. */
export function mapRows(rows: readonly RawRow[], list: readonly ReferrerEntry[]): ReferralRow[] {
  const out = new Map<string, ReferralRow>();
  for (const r of rows) {
    const [d, page, src] = r.dimensionValues.map((v) => v.value);
    const m = /^(\d{4})(\d{2})(\d{2})$/.exec(d);
    const visits = Number(r.metricValues[0].value);
    if (!m || !Number.isFinite(visits) || visits < 0) continue;
    const hit = classifyReferral({ referrer: `https://${src}`, utmSource: src }, list);
    if (!hit) continue;
    const day = `${m[1]}-${m[2]}-${m[3]}`;
    const cut = page.split(/[?#]/)[0] || "/";
    const path = cut.startsWith("/") ? cut : `/${cut}`;
    const key = `${day}|${path}|${hit.vendor}|${hit.assistant}`;
    const row = out.get(key);
    if (row) row.visits += visits;
    else out.set(key, { day, path, kind: "referral", vendor: hit.vendor, name: hit.assistant, visits });
  }
  return [...out.values()].sort((a, b) => a.day.localeCompare(b.day) || a.path.localeCompare(b.path) || a.name.localeCompare(b.name));
}
