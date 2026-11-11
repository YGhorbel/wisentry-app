import { normalizeForQuote } from "./pipeline";
import type { Brief, Extraction } from "./schema";

/** Judge seam: a hosted model from a different provider in the real eval, a fake in tests. Batched: one call answers many items. */
export type Judge = {
  equivalent(items: Array<{ field: string; expected: unknown; got: unknown }>): Promise<boolean[]>;
  /** `context` is the page text around the field's quote (about 300 characters either side), not the whole page. */
  supported(items: Array<{ context: string; value: unknown }>): Promise<boolean[]>;
};

const FIELDS = ["product", "oneLiner", "audience", "problem", "competitors", "keywords", "countries"] as const;
export type FieldVerdict = "correct" | "miss" | "wrong" | "extra";

/**
 * Compare one extracted Brief with the hand-written expectation.
 * correct = both missing, or both present and judged equivalent; miss = expected but absent; wrong = present but different;
 * extra = extracted where the expectation says missing. `unsupported` = observed values the page does not back up (invented).
 */
const WINDOW = 300;

/** Text around the quote, or null when the quote is not on the page. */
export function quoteWindow(pageText: string, quote: string | undefined): string | null {
  if (!quote) return null;
  const hay = normalizeForQuote(pageText);
  const at = hay.indexOf(normalizeForQuote(quote));
  return at < 0 ? null : hay.slice(Math.max(0, at - WINDOW), at + normalizeForQuote(quote).length + WINDOW);
}

export async function scoreSite(expected: Extraction, brief: Brief, pageText: string, judge: Judge) {
  const perField = {} as Record<(typeof FIELDS)[number], FieldVerdict>;
  const unsupported: string[] = [];
  const extras: string[] = [];
  const supportAsk: Array<{ field: string; context: string; value: unknown }> = [];
  const equalAsk: Array<{ field: string; expected: unknown; got: unknown }> = [];
  for (const f of FIELDS) {
    const e = expected[f];
    const g = brief[f];
    if (g.status === "observed") {
      const ctx = quoteWindow(pageText, g.quote);
      if (ctx === null) unsupported.push(f);
      else supportAsk.push({ field: f, context: ctx, value: g.value });
    }
    if (e.status === "missing" && g.status === "missing") perField[f] = "correct";
    else if (e.status === "missing") (perField[f] = "extra", extras.push(f));
    else if (g.status === "missing") perField[f] = "miss";
    else equalAsk.push({ field: f, expected: e.value, got: g.value });
  }
  const sup = supportAsk.length ? await judge.supported(supportAsk.map(({ context, value }) => ({ context, value }))) : [];
  supportAsk.forEach((a, i) => { if (!sup[i]) unsupported.push(a.field); });
  const eq = equalAsk.length ? await judge.equivalent(equalAsk.map(({ field, expected, got }) => ({ field, expected, got }))) : [];
  equalAsk.forEach((a, i) => { perField[a.field as (typeof FIELDS)[number]] = eq[i] ? "correct" : "wrong"; });
  const correct = Object.values(perField).filter((v) => v === "correct").length;
  // "Both missing" is easy to get right, so also report accuracy over only the fields the key says are present.
  const presentFields = FIELDS.filter((f) => expected[f].status !== "missing");
  const presentCorrect = presentFields.filter((f) => perField[f] === "correct").length;
  return { perField, correct, total: FIELDS.length, presentCorrect, presentTotal: presentFields.length, unsupported, extras };
}
