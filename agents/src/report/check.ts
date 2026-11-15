import { newSentenceId, MAX_CLAIMS_PER_SENTENCE, MAX_SENTENCE_CHARS, type Sentence } from "./schema";
import { lintProse } from "./lint";
import { UNCHECKABLE, numbersIn } from "./wording";

/**
 * The sentence-to-claim check (brick 7, the deterministic half of the exit check). A sentence ships only if every rule holds; otherwise it is dropped and
 * counted by reason id, never by text. A sentence is judged against the claims and quotes it cites and nothing else.
 */
export type SourceClaim = { text: string; quotes: string[] };
export type CheckCtx = { claims: Map<string, SourceClaim>; brandNames: string[] };
export type Draft = { text: string; claimIds: string[] };
export type CheckResult = { ok: true } | { ok: false; reason: string };

/** Share of a sentence's content words that must appear in what it cites. Set from the fixtures before any real-model run (see tests/report-check.test.ts). */
export const MIN_OVERLAP = 0.6;
const STOP = new Set("that this with from they them their have has had were was been being for and the are but not you your who what when which will would could should about into than then there these those also just like more some such very over under after before where while because".split(" "));

const words = (s: string): string[] => (s.toLowerCase().match(/\p{L}[\p{L}\p{N}'-]*/gu) ?? []).map((w) => w.replace(/^['-]+|['-]+$/g, "")).filter(Boolean);
const stem = (w: string): string => w.slice(0, 5);
const oneSentence = (t: string): boolean => {
  const seg = [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(t.trim())].filter((x) => x.segment.trim());
  return seg.length === 1;
};
/** Capitalised words that are not the first word: names of products, places or people. */
export function namesIn(text: string): string[] {
  const toks = text.trim().split(/\s+/);
  const out: string[] = [];
  for (let i = 1; i < toks.length; i++) {
    const w = toks[i].replace(/^[("'“]+|[)"'”.,;:!?]+$/g, "").replace(/['’]s$/, "");
    if (/^\p{Lu}\p{Ll}+/u.test(w) && !/[.!?]$/.test(toks[i - 1])) out.push(w);
  }
  return out;
}

export function checkSentence(s: Draft, ctx: CheckCtx): CheckResult {
  const text = s.text.trim();
  if (!text || text.length > MAX_SENTENCE_CHARS || !oneSentence(text)) return { ok: false, reason: "sentence_shape" };
  if (s.claimIds.length < 1 || s.claimIds.length > MAX_CLAIMS_PER_SENTENCE) return { ok: false, reason: "sentence_unmapped" };
  const cited: SourceClaim[] = [];
  for (const id of s.claimIds) {
    const c = ctx.claims.get(id);
    if (!c) return { ok: false, reason: "sentence_unmapped" };
    cited.push(c);
  }
  const corpus = cited.flatMap((c) => [c.text, ...c.quotes]).join("\n");
  const shown = new Set(numbersIn(corpus));
  if (!numbersIn(text).every((n) => shown.has(n))) return { ok: false, reason: "number_not_shown" };

  const known = new Set([...words(corpus), ...ctx.brandNames.flatMap((b) => words(b))]);
  for (const n of namesIn(text)) if (!words(n).every((w) => known.has(w))) return { ok: false, reason: "name_not_shown" };

  const m = text.match(UNCHECKABLE);
  if (m && !corpus.toLowerCase().includes(m[0].toLowerCase())) return { ok: false, reason: "uncheckable_wording" };

  const have = new Set([...known].map(stem));
  const content = words(text).filter((w) => w.length >= 4 && !STOP.has(w) && !/^\d/.test(w));
  if (content.length > 0 && content.filter((w) => have.has(stem(w))).length / content.length < MIN_OVERLAP) return { ok: false, reason: "low_overlap" };

  if (lintProse(text).length > 0) return { ok: false, reason: "lint_banned" };
  return { ok: true };
}

export function checkSection(drafts: Draft[], ctx: CheckCtx): { kept: Sentence[]; dropped: Record<string, number> } {
  const kept: Sentence[] = [];
  const dropped: Record<string, number> = {};
  for (const d of drafts) {
    const r = checkSentence(d, ctx);
    if (r.ok) kept.push({ id: newSentenceId(), text: d.text.trim(), claimIds: [...d.claimIds] });
    else dropped[r.reason] = (dropped[r.reason] ?? 0) + 1;
  }
  return { kept, dropped };
}
