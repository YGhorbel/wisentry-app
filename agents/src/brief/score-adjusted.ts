import { normalizeForQuote } from "./pipeline";
import { quoteWindow, type FieldVerdict } from "./score";
import type { Brief, Extraction } from "./schema";
import { filterItems, termsMatch } from "./support";

/**
 * Brick 2 accuracy, step 2: the two scoring artifacts. Reported next to the raw rules on the same outputs, never instead of them.
 * - keywords: a keyword list comes from many places on a page, so items are checked against the whole page and the key is a sample,
 *   not an exhaustive list: correct when most items are on the page and the list covers enough of the key (judge only as a fallback).
 *   Suggester guesses (`inferred`) are not extraction and are not scored here.
 * - one-liner: judged for support by the page and for not contradicting the key, not for matching one hand-written paraphrase.
 */
export type KeywordFit = { evidence: string; ok: boolean };
export type OneLinerFit = { evidence: string; supported: boolean; contradicts: boolean };
export type AdjustedJudge = {
  keywordFit(items: Array<{ got: string[]; expected: string[] }>): Promise<KeywordFit[]>;
  oneLinerFit(items: Array<{ value: string; excerpt: string; reference: string }>): Promise<OneLinerFit[]>;
};

/** Fixed before the run, from the key being one author's sample of page terms; the 25% and 50% variants are sensitivity checks only. */
export const KEYWORD_COVERAGE = 1 / 3;
const ON_PAGE_MIN = 0.9;
const HEAD_CHARS = 600;

export function keywordCoverage(got: string[], expected: string[]): number {
  if (expected.length === 0) return 0;
  return expected.filter((e) => got.some((g) => termsMatch(g, e))).length / expected.length;
}

export type Flip = { field: "keywords" | "oneLiner"; raw: FieldVerdict; adjusted: FieldVerdict; evidence: string };
export type AdjustedResult = {
  perField: { keywords: FieldVerdict; oneLiner: FieldVerdict };
  flips: Flip[];
  /** Deterministic only (no judge) at three coverage thresholds. */
  sensitivity: { t25: FieldVerdict; t33: FieldVerdict; t50: FieldVerdict };
};

const verdictWhenOneSideMissing = (e: unknown, g: unknown): FieldVerdict | null => (!e && !g ? "correct" : !e ? "extra" : !g ? "miss" : null);

export async function scoreAdjusted(
  expected: Extraction,
  brief: Brief,
  pageText: string,
  judge: AdjustedJudge,
  raw: { keywords: FieldVerdict; oneLiner: FieldVerdict },
): Promise<AdjustedResult> {
  const hay = normalizeForQuote(pageText);
  const flips: Flip[] = [];

  // --- keywords ---
  const ek = expected.keywords.status !== "missing" && Array.isArray(expected.keywords.value) ? expected.keywords.value.map(String) : null;
  const gotKw = brief.keywords.status === "observed" && Array.isArray(brief.keywords.value) ? brief.keywords.value.map(String) : null;
  let keywords: FieldVerdict = verdictWhenOneSideMissing(ek, gotKw) ?? "wrong";
  let keywordEvidence = "unchanged rule";
  let sensitivity: AdjustedResult["sensitivity"] = { t25: keywords, t33: keywords, t50: keywords };
  let kwAsk: { got: string[]; expected: string[] } | null = null;
  if (ek && gotKw) {
    const onPage = gotKw.length ? filterItems(gotKw, hay).kept.length / gotKw.length : 0;
    const coverage = keywordCoverage(gotKw, ek);
    const pass = (t: number): FieldVerdict => (onPage >= ON_PAGE_MIN && coverage >= t ? "correct" : "wrong");
    sensitivity = { t25: pass(0.25), t33: pass(KEYWORD_COVERAGE), t50: pass(0.5) };
    keywordEvidence = `coverage ${coverage.toFixed(2)}, on page ${onPage.toFixed(2)}`;
    keywords = sensitivity.t33;
    // Items that are not on the page are invented; no judge may rescue them. Otherwise the judge is the fallback for a low coverage.
    if (keywords === "wrong" && onPage >= ON_PAGE_MIN) kwAsk = { got: gotKw, expected: ek };
  }

  // --- one-liner ---
  const eo = expected.oneLiner.status !== "missing" ? expected.oneLiner : null;
  const go = brief.oneLiner.status === "observed" ? brief.oneLiner : null;
  let oneLiner: FieldVerdict = verdictWhenOneSideMissing(eo, go) ?? "wrong";
  let oneAsk: { value: string; excerpt: string; reference: string } | null = null;
  if (eo && go) {
    const window = quoteWindow(pageText, go.quote);
    oneAsk = { value: String(go.value), excerpt: window === null ? hay.slice(0, HEAD_CHARS) : `${hay.slice(0, HEAD_CHARS)}\n...\n${window}`, reference: String(eo.value) };
  }

  const [kwVerdict, oneVerdict] = await Promise.all([kwAsk ? judge.keywordFit([kwAsk]) : null, oneAsk ? judge.oneLinerFit([oneAsk]) : null]);
  if (kwVerdict?.[0]) {
    keywords = kwVerdict[0].ok ? "correct" : "wrong";
    keywordEvidence = `${keywordEvidence}; judge: ${kwVerdict[0].evidence}`;
  }
  let oneEvidence = "unchanged rule";
  if (oneVerdict?.[0]) {
    oneLiner = oneVerdict[0].supported && !oneVerdict[0].contradicts ? "correct" : "wrong";
    oneEvidence = oneVerdict[0].evidence;
  }

  if (keywords !== raw.keywords) flips.push({ field: "keywords", raw: raw.keywords, adjusted: keywords, evidence: keywordEvidence });
  if (oneLiner !== raw.oneLiner) flips.push({ field: "oneLiner", raw: raw.oneLiner, adjusted: oneLiner, evidence: oneEvidence });
  return { perField: { keywords, oneLiner }, flips, sensitivity };
}
