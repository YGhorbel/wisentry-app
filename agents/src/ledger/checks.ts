import { normalizeForQuote } from "../brief/pipeline";
import { scanForInjection } from "../brief/injection";
import type { ClaimInput, ClaimType, EvidenceRecord, Rule, SourceDoc } from "./schema";

/** Pure deterministic Verifier checks. No I/O and no clock: `now` is always passed in. */

export const DEFAULT_THRESHOLDS: Record<ClaimType, number> = { demand: 3, objection: 3, segment: 3, competitor: 1, fact: 1 };
export const DEFAULT_STALE_DAYS = 180;
const DAY_MS = 86_400_000;

export type CheckResult = {
  kept: EvidenceRecord[];
  dropped: { id: string; rule: Rule }[];
  downgrades: Rule[];
  caveats: string[];
  reject?: Rule;
};

export function spanExists(ev: EvidenceRecord, src: SourceDoc): boolean {
  return normalizeForQuote(src.text).includes(normalizeForQuote(ev.quote));
}

export function languageTagged(ev: EvidenceRecord): boolean {
  return typeof ev.language === "string" && ev.language.trim().length > 0;
}

export function dateInWindow(ev: EvidenceRecord, window?: { from: string; to: string }): boolean {
  if (!window) return true;
  if (!ev.publishedAt) return false;
  const t = Date.parse(ev.publishedAt);
  return t >= Date.parse(window.from) && t <= Date.parse(window.to);
}

export function injectionFree(ev: EvidenceRecord): boolean {
  return scanForInjection(ev.quote).length === 0;
}

const threadOf = (ev: EvidenceRecord, sources: Map<string, SourceDoc>): string => {
  const s = sources.get(ev.sourceId);
  return s ? `t:${s.threadKey}` : `s:${ev.sourceId}`;
};

export function collapseThreads(
  evs: EvidenceRecord[],
  sources: Map<string, SourceDoc>,
): { kept: EvidenceRecord[]; duplicates: string[] } {
  const best = new Map<string, EvidenceRecord>();
  for (const ev of evs) {
    const key = threadOf(ev, sources);
    const cur = best.get(key);
    if (!cur || ev.confidence > cur.confidence || (ev.confidence === cur.confidence && ev.id < cur.id)) best.set(key, ev);
  }
  const keptIds = new Set([...best.values()].map((e) => e.id));
  return { kept: evs.filter((e) => keptIds.has(e.id)), duplicates: evs.filter((e) => !keptIds.has(e.id)).map((e) => e.id) };
}

export function distinctSourceCount(evs: EvidenceRecord[], sources: Map<string, SourceDoc>): number {
  return new Set(evs.map((e) => threadOf(e, sources))).size;
}

export function meetsThreshold(type: ClaimType, n: number, thresholds: Record<ClaimType, number> = DEFAULT_THRESHOLDS): boolean {
  return n >= thresholds[type];
}

export function newestDate(evs: EvidenceRecord[], sources: Map<string, SourceDoc>): Date | undefined {
  let max: number | undefined;
  for (const ev of evs) {
    const s = sources.get(ev.sourceId);
    const iso = ev.publishedAt ?? s?.publishedAt ?? s?.fetchedAt;
    const t = iso ? Date.parse(iso) : NaN;
    if (!Number.isNaN(t) && (max === undefined || t > max)) max = t;
  }
  return max === undefined ? undefined : new Date(max);
}

export function isStale(evs: EvidenceRecord[], sources: Map<string, SourceDoc>, now: Date, staleDays = DEFAULT_STALE_DAYS): boolean {
  const newest = newestDate(evs, sources);
  return newest !== undefined && now.getTime() - newest.getTime() > staleDays * DAY_MS;
}

export function runChecks(
  claim: ClaimInput,
  evidence: Map<string, EvidenceRecord>,
  sources: Map<string, SourceDoc>,
  opts: { now: Date; staleDays?: number; thresholds?: Partial<Record<ClaimType, number>> },
): CheckResult {
  // The claim was written by a model that read untrusted text; its own wording is scanned like a quote.
  if (scanForInjection(claim.text).length > 0) return { kept: [], dropped: [], downgrades: [], caveats: [], reject: "injection_suspected" };
  const unknown = claim.evidenceIds.filter((id) => !evidence.has(id));
  if (unknown.length > 0) {
    return { kept: [], dropped: unknown.map((id) => ({ id, rule: "unknown_evidence_id" as Rule })), downgrades: [], caveats: [], reject: "unknown_evidence_id" };
  }

  const dropped: CheckResult["dropped"] = [];
  const valid: EvidenceRecord[] = [];
  for (const id of claim.evidenceIds) {
    const ev = evidence.get(id)!;
    const src = sources.get(ev.sourceId);
    let rule: Rule | undefined;
    if (!src || !spanExists(ev, src)) rule = "span_missing";
    else if (!languageTagged(ev)) rule = "language_missing";
    else if (!dateInWindow(ev, claim.window)) rule = "out_of_window";
    else if (!injectionFree(ev)) rule = "injection_suspected";
    if (rule) dropped.push({ id, rule });
    else valid.push(ev);
  }
  if (valid.length === 0) return { kept: [], dropped, downgrades: [], caveats: [], reject: "no_valid_evidence" };

  const { kept, duplicates } = collapseThreads(valid, sources);
  for (const id of duplicates) dropped.push({ id, rule: "duplicate_thread" });

  const downgrades: Rule[] = [];
  const caveats: string[] = [];
  const thresholds = { ...DEFAULT_THRESHOLDS, ...opts.thresholds };
  const n = distinctSourceCount(kept, sources);
  if (!meetsThreshold(claim.claimType, n, thresholds)) {
    downgrades.push("below_threshold");
    caveats.push(`${n} of ${thresholds[claim.claimType]} sources`);
  }
  const staleDays = opts.staleDays ?? DEFAULT_STALE_DAYS;
  if (isStale(kept, sources, opts.now, staleDays)) {
    downgrades.push("stale_data");
    caveats.push(`data older than ${staleDays} days`);
  }
  return { kept, dropped, downgrades, caveats };
}
