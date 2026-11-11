import { REDDIT_ANCHORS } from "./reddit-anchors";
import type { AgeBasis } from "./post";

/** Freshness gatekeeper (S16). "Now" is always injected so replayed data from an older day can be judged on that day. */
export type Clock = () => Date;
const DAY = 86_400_000;
const UNIT_MS: Record<string, number> = { minute: 60_000, min: 60_000, m: 60_000, hour: 3_600_000, h: 3_600_000, day: DAY, d: DAY, week: 7 * DAY, w: 7 * DAY, month: 30 * DAY, mo: 30 * DAY, year: 365 * DAY, y: 365 * DAY, yr: 365 * DAY };
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const REL = /\b(\d{1,4})\s*(minutes?|mins?|hours?|days?|weeks?|months?|years?|yrs?|mo|h|d|w|y)\b\.?\s+ago\b/i;
const REL_COMPACT = /\b(\d{1,4})(mo|h|d|w|y)\s+ago\b/i;
const ABS_MONTH = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+(20\d\d|19\d\d)\b/i;
const ABS_ISO = /\b(20\d\d|19\d\d)-(\d\d)-(\d\d)\b/;

/** Reads the earliest date phrase in the first 2,000 characters. Relative phrases are relative to when the page was fetched. */
export function ageFromPageText(text: string, fetchedAt: Date): Date | undefined {
  const head = text.slice(0, 2000);
  const found: { at: number; date: Date }[] = [];
  const rel = REL.exec(head) ?? REL_COMPACT.exec(head);
  if (rel) {
    const unit = rel[2].toLowerCase().replace(/s$/, "");
    const ms = UNIT_MS[unit] ?? UNIT_MS[unit.replace(/s$/, "")];
    if (ms) found.push({ at: rel.index, date: new Date(fetchedAt.getTime() - Number(rel[1]) * ms) });
  }
  const m = ABS_MONTH.exec(head);
  if (m) found.push({ at: m.index, date: new Date(Date.UTC(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()), Number(m[2]))) });
  const iso = ABS_ISO.exec(head);
  if (iso) found.push({ at: iso.index, date: new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))) });
  found.sort((a, b) => a.at - b.at);
  const d = found[0]?.date;
  return d && Number.isFinite(d.getTime()) ? d : undefined;
}

/** The first absolute date (month name or ISO) in the text. Relative phrases are ignored: their reference time is unknown for a search snippet. */
export function absoluteDate(text: string): Date | undefined {
  const found: { at: number; date: Date }[] = [];
  const m = ABS_MONTH.exec(text);
  if (m) found.push({ at: m.index, date: new Date(Date.UTC(Number(m[3]), MONTHS.indexOf(m[1].toLowerCase()), Number(m[2]))) });
  const iso = ABS_ISO.exec(text);
  if (iso) found.push({ at: iso.index, date: new Date(Date.UTC(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]))) });
  found.sort((a, b) => a.at - b.at);
  const d = found[0]?.date;
  return d && Number.isFinite(d.getTime()) ? d : undefined;
}

const ANCHORS = (a: ReadonlyArray<readonly [string, string]>) => a.map(([id, d]) => [parseInt(id, 36), Date.parse(`${d}T12:00:00Z`)] as const).sort((x, y) => x[0] - y[0]);

/** Reddit ids grow with time, so a thread's date can be estimated from its id before fetching it. Outside the anchor range: unknown. */
export function estimateRedditDate(id36: string, anchors: ReadonlyArray<readonly [string, string]> = REDDIT_ANCHORS): Date | undefined {
  if (!/^[0-9a-z]{3,10}$/i.test(id36)) return undefined;
  const n = parseInt(id36.toLowerCase(), 36);
  const pts = ANCHORS(anchors);
  if (pts.length < 2 || n < pts[0][0] || n > pts[pts.length - 1][0]) return undefined;
  for (let i = 1; i < pts.length; i++) {
    const [n0, t0] = pts[i - 1], [n1, t1] = pts[i];
    if (n <= n1) return new Date(n1 === n0 ? t1 : t0 + ((n - n0) / (n1 - n0)) * (t1 - t0));
  }
  return undefined;
}

export type AgeInput = { sourceDate?: string; pageText?: string; fetchedAt?: Date; url?: string };
export function postedAt(i: AgeInput): { at?: Date; basis: AgeBasis } {
  if (i.sourceDate) { const d = new Date(i.sourceDate); if (Number.isFinite(d.getTime())) return { at: d, basis: "source" }; }
  if (i.pageText && i.fetchedAt) { const d = ageFromPageText(i.pageText, i.fetchedAt); if (d) return { at: d, basis: "page_text" }; }
  const id = i.url ? /\/comments\/([a-z0-9]+)/i.exec(i.url)?.[1] : undefined;
  if (id) { const d = estimateRedditDate(id); if (d) return { at: d, basis: "id_estimate" }; }
  return { at: undefined, basis: "unknown" };
}

/** Unknown age is kept and counted, never dropped silently. A date in the future counts as fresh. */
export function gate(at: Date | undefined, now: Date, maxAgeDays = 14): "fresh" | "stale" | "unknown" {
  if (!at) return "unknown";
  return now.getTime() - at.getTime() > maxAgeDays * DAY ? "stale" : "fresh";
}
