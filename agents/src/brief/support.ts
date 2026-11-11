/** Deterministic checks that a value is backed by its own evidence (brick 2 accuracy, step 1). No model involved. */

const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
// Content words: 4+ letters, cut to 5 characters so inflections ("particulier", "particulieren") still match. No English-only stopword list.
const contentTokens = (s: string) => (fold(s).match(/[\p{L}\p{N}]{4,}/gu) ?? []).map((w) => w.slice(0, 5));

/** Share of a free-text value's content words that its quote must contain. */
export const MIN_COVERAGE = 0.6;

/** A free-text value (one-liner, audience, problem) is supported when it sits inside its quote or most of its content words do. */
export function supportText(value: string, quote: string): boolean {
  const v = fold(value).trim();
  const q = fold(quote);
  if (v && q.includes(v)) return true;
  const words = contentTokens(v);
  if (words.length === 0) return false;
  const inQuote = contentTokens(q);
  // "find" must match "finding": after the 5-character cut, a word matches when one stem is a prefix of the other.
  const covered = (w: string) => inQuote.some((t) => t.startsWith(w) || w.startsWith(t));
  return words.filter(covered).length / words.length >= MIN_COVERAGE;
}

const stemMatch = (a: string, b: string) => a.startsWith(b) || b.startsWith(a);

/** Two short terms name the same thing: equal after folding, or every content word of the shorter one is in the longer one. */
export function termsMatch(a: string, b: string): boolean {
  const fa = fold(a).trim();
  const fb = fold(b).trim();
  if (fa === "" || fb === "") return false;
  if (fa === fb) return true;
  const [short, long] = [contentTokens(fa), contentTokens(fb)].sort((x, y) => x.length - y.length);
  return short.length > 0 && short.every((w) => long.some((t) => stemMatch(t, w)));
}

/** List items (countries, keywords) must each appear in their evidence text; unsupported ones are dropped, not guessed at. */
export function filterItems(items: string[], evidence: string): { kept: string[]; dropped: number } {
  const hay = fold(evidence);
  const kept = items.filter((x) => {
    const n = fold(x).trim();
    return n !== "" && hay.includes(n);
  });
  return { kept, dropped: items.length - kept.length };
}
