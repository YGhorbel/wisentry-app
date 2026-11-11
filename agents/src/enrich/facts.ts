import { scanForInjection } from "../brief/injection";
import { normalizeForQuote } from "../brief/pipeline";
import { supportText } from "../brief/support";

/**
 * Deterministic filters for company facts. Company-level only: no people data, job changes, LinkedIn or other platform profiles,
 * emails or contact lookups (personal data and rule R5; that is the lead chain, brick 11). No prices are stored in claims.
 * Each dropped fact is counted by rule name; nothing here logs text.
 */
export const FACT_FIELDS = ["what_it_does", "product_categories", "pricing_page", "funding_or_size", "target_audience"] as const;
export type FactField = (typeof FACT_FIELDS)[number];
export const MODEL_FIELDS = ["what_it_does", "product_categories", "funding_or_size", "target_audience"] as const;
export const MIN_QUOTE_CHARS = 8;

export type RawFact = { field: (typeof MODEL_FIELDS)[number]; value: string; quote: string };
export type KeptFact = { field: FactField; value: string; quote: string };
export type DropRule = "injection_suspected" | "quote_too_short" | "quote_not_on_page" | "people_data" | "price_in_fact" | "value_not_in_quote";

// Any currency amount or per-period rate. Funding amounts are dropped too (conservative, founder decision: keep these filters for now).
export const PRICE = /[$€£¥]\s?\d|\d\s?(usd|eur|gbp|dollars?|euros?)\b|\bper (month|year|user|seat)\b|\/\s?(mo|month|yr|year)\b/i;
// Emails, phone numbers, platform profile links, person titles.
export const PEOPLE = /[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s().-]{8,}\d|linkedin\.com|twitter\.com|facebook\.com|instagram\.com|\bx\.com\/|\b(ceo|cto|cfo|coo|founders?|co-?founders?|chief [a-z]+ officer)\b/i;

/** Contact details and profile links removed from stored page text. */
export const REDACT = /[\w.+-]+@[\w-]+\.[\w.]+|\+?\d[\d\s().-]{8,}\d|(?:https?:\/\/)?(?:[\w-]+\.)?(?:linkedin|twitter|facebook|instagram)\.com\S*/gi;

const fold1 = (s: string): string => s.replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').toLowerCase();

/** The page's own text for a quote that matches it ignoring case and curly quotes (so the ledger gets a real, exact span). */
export function locateSpan(page: string, quote: string): string | undefined {
  const q = quote.trim();
  const p = fold1(page), f = fold1(q);
  if (p.length !== page.length || f.length !== q.length) return undefined; // folding changed a length: do not guess
  const i = p.indexOf(f);
  return i < 0 ? undefined : page.slice(i, i + q.length);
}

export function checkFact(f: { value: string; quote: string }, page: string): { ok: true; quote: string } | { ok: false; rule: DropRule } {
  if (scanForInjection(`${f.value}\n${f.quote}`).length > 0) return { ok: false, rule: "injection_suspected" };
  if (f.quote.trim().length < MIN_QUOTE_CHARS) return { ok: false, rule: "quote_too_short" };
  if (!normalizeForQuote(page).includes(normalizeForQuote(f.quote))) return { ok: false, rule: "quote_not_on_page" };
  const span = locateSpan(page, f.quote);
  if (!span) return { ok: false, rule: "quote_not_on_page" };
  if (PEOPLE.test(f.value) || PEOPLE.test(span)) return { ok: false, rule: "people_data" };
  if (PRICE.test(f.value) || PRICE.test(span)) return { ok: false, rule: "price_in_fact" };
  if (!supportText(f.value, span)) return { ok: false, rule: "value_not_in_quote" };
  return { ok: true, quote: span };
}

export function filterFacts(raw: RawFact[], page: string): { kept: KeptFact[]; dropped: Partial<Record<DropRule, number>> } {
  const kept: KeptFact[] = [];
  const dropped: Partial<Record<DropRule, number>> = {};
  for (const f of raw) {
    const r = checkFact(f, page);
    if (r.ok) kept.push({ field: f.field, value: f.value, quote: r.quote });
    else dropped[r.rule] = (dropped[r.rule] ?? 0) + 1;
  }
  return { kept, dropped };
}

/** A short quote that shows a pricing page exists, with no price in it; undefined when no clean span exists. */
export function pricingSpan(page: string): string | undefined {
  const m = /\b(pricing|plans?)\b/i.exec(page);
  if (!m) return undefined;
  const span = page.slice(Math.max(0, m.index - 10), m.index + 70).trim();
  return span.length >= MIN_QUOTE_CHARS && !PRICE.test(span) && !PEOPLE.test(span) && scanForInjection(span).length === 0 ? span : undefined;
}
