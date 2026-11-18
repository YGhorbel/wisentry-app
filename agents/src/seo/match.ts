import { isStopWord, tokens } from "../visibility/fanout";

/**
 * A6 v1: match Search Console queries to our AI-visibility prompts. Pure: no model, no embedding, no network.
 * Rule (founder, 2026-11-17): normalise both sides, drop stopwords and our brand, score by word overlap.
 */

export const MATCH_METHOD = "token_overlap_v1";
/** Provisional. A query matches a prompt when the score is at least this. */
export const MATCH_THRESHOLD = 0.5;

export type BrandSource = { name: string; aliases?: string[]; domains?: string[] };
export type MatchPrompt = { id: string; text: string };
export type QueryMatch = { query: string; promptId?: string; score: number; method: typeof MATCH_METHOD; matched: boolean };

/** Domain stem: host without "www." and without the public suffix ("acmecloud.io" and "acme.co.uk" give "acmecloud" and "acme"). */
function domainStem(raw: string): string {
  const host = (raw.includes("//") ? (() => { try { return new URL(raw).hostname; } catch { return raw; } })() : raw.split("/")[0]!).toLowerCase().replace(/^www\./, "");
  return host.split(".")[0] ?? "";
}

/** Brand words to drop: each word of the name and aliases, the name joined without spaces, and the domain stems. */
export function brandTokens(entities: BrandSource[]): Set<string> {
  const out = new Set<string>();
  for (const e of entities) {
    for (const s of [e.name, ...(e.aliases ?? [])]) {
      const ts = tokens(s);
      for (const t of ts) out.add(t);
      if (ts.length > 1) out.add(ts.join(""));
    }
    for (const d of e.domains ?? []) for (const t of tokens(domainStem(d))) out.add(t);
  }
  return out;
}

/** Lowercase, punctuation stripped, stopwords and brand words dropped, as a set of words. */
export function normaliseText(s: string, brand: ReadonlySet<string>): Set<string> {
  return new Set(tokens(s).filter((t) => !isStopWord(t) && !brand.has(t)));
}

/** Shared words divided by the size of the smaller set; 0 when either side is empty. */
export function overlapScore(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let shared = 0;
  for (const t of a) if (b.has(t)) shared++;
  return shared / Math.min(a.size, b.size);
}

/**
 * One result per input query, in order. The best prompt wins; ties go to the lower prompt id. A query under the threshold is kept
 * with `matched: false`, no prompt id and its best score, never dropped.
 */
export function matchQueries(queries: { query: string }[], prompts: MatchPrompt[], opts: { brand: ReadonlySet<string>; threshold?: number }): QueryMatch[] {
  const threshold = opts.threshold ?? MATCH_THRESHOLD;
  const sorted = [...prompts].sort((a, b) => a.id.localeCompare(b.id));
  const sides = sorted.map((p) => ({ id: p.id, words: normaliseText(p.text, opts.brand) }));
  return queries.map(({ query }) => {
    const q = normaliseText(query, opts.brand);
    let best = { id: undefined as string | undefined, score: 0 };
    for (const p of sides) {
      const score = overlapScore(q, p.words);
      if (score > best.score) best = { id: p.id, score };
    }
    const matched = best.id !== undefined && best.score >= threshold;
    return matched ? { query, promptId: best.id, score: best.score, method: MATCH_METHOD, matched } : { query, score: best.score, method: MATCH_METHOD, matched: false };
  });
}
