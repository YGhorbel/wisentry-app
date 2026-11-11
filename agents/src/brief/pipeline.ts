import { emptyBrief, type Brief, type Extraction } from "./schema";
import { filterItems, supportText } from "./support";

const MIN_QUOTE_CHARS = 8;
// Name-like fields must appear inside their own quote, so a real-but-unrelated quote cannot vouch for an attacker's value.
const ENTITY_FIELDS = new Set<string>(["product", "competitors"]);
// Free-text values must be backed by their own quote (support.ts); names are checked above, lists below.
const TEXT_FIELDS = new Set<string>(["oneLiner", "audience", "problem"]);
const MAX_SUGGESTIONS = 8;

export function normalizeForQuote(s: string): string {
  return s.replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
}

const FIELDS = ["product", "oneLiner", "audience", "problem", "competitors", "keywords", "countries"] as const;

export type Rejection = {
  field: string;
  rule: "quote_too_short" | "quote_not_on_page" | "name_not_in_quote" | "value_not_in_quote" | "item_not_in_quote" | "item_not_on_page";
};

/**
 * Deterministic guard against invented fields: an observed field must quote text that is really on the page, and its value
 * must be backed by that evidence. `support: false` keeps only the brick 2 quote rules (the same-sample baseline for the eval).
 */
export function verifyQuotes(extraction: Extraction, pageText: string, opts: { support?: boolean } = {}): { extraction: Extraction; invented: string[]; reasons: Rejection[] } {
  const support = opts.support !== false;
  const haystack = normalizeForQuote(pageText);
  const out = { ...extraction } as Record<string, unknown>;
  const invented: string[] = [];
  const reasons: Rejection[] = [];
  const reject = (f: string, rule: Rejection["rule"], downgrade: boolean) => {
    if (downgrade) out[f] = { status: "missing" };
    if (!invented.includes(f)) invented.push(f);
    reasons.push({ field: f, rule });
  };
  for (const f of FIELDS) {
    const field = extraction[f];
    if (field.status !== "observed") continue;
    const q = normalizeForQuote(field.quote ?? "");
    const values = (Array.isArray(field.value) ? field.value : [field.value]).map((v) => normalizeForQuote(String(v ?? "")));
    if (q.length < MIN_QUOTE_CHARS && !values.every((v) => v === q)) { reject(f, "quote_too_short", true); continue; }
    if (!haystack.includes(q)) { reject(f, "quote_not_on_page", true); continue; }
    if (ENTITY_FIELDS.has(f) && !values.every((v) => v !== "" && q.includes(v))) { reject(f, "name_not_in_quote", true); continue; }
    if (!support) continue;
    if (TEXT_FIELDS.has(f)) {
      if (!supportText(String(field.value ?? ""), q)) reject(f, "value_not_in_quote", true);
    } else if (f === "countries" || f === "keywords") {
      // Countries must be named in their own quote; a keyword list is gathered from the whole page, so its evidence is the page.
      const inQuote = f === "countries";
      const { kept, dropped } = filterItems(Array.isArray(field.value) ? field.value.map(String) : [], inQuote ? q : haystack);
      if (kept.length === 0) reject(f, inQuote ? "item_not_in_quote" : "item_not_on_page", true);
      else if (dropped > 0) {
        out[f] = { ...field, value: kept };
        reject(f, inQuote ? "item_not_in_quote" : "item_not_on_page", false);
      }
    }
  }
  return { extraction: out as Extraction, invented, reasons };
}

export function buildDraft(i: { projectId: string; sourceUrl: string; lang?: string; extraction: Extraction; fetchedAt: string }): Brief {
  const b = emptyBrief({ projectId: i.projectId, sourceUrl: i.sourceUrl, createdBy: "site" });
  b.fetchedAt = i.fetchedAt;
  const primary = i.lang?.trim().split(/[-_]/)[0]?.toLowerCase();
  if (primary && /^[a-z]{2,3}$/.test(primary)) {
    b.pageLanguage = primary;
    b.languages = { status: "observed", value: [primary], quote: `<html lang="${primary}">` };
  }
  const e = i.extraction;
  b.product = e.product;
  b.oneLiner = e.oneLiner;
  b.audience = e.audience;
  b.problem = e.problem;
  b.competitors = e.competitors;
  b.keywords = e.keywords;
  b.countries = e.countries;
  return b;
}

export type Suggestions = { targetCommunities: string[]; keywords: string[]; negativeKeywords: string[] };

// Suggestions come from a model that read attacker-influenced text: keep only short plain names, no URLs, mentions or markup.
const SAFE_ITEM = /^(?:r\/\w{2,21}|[\p{L}\p{N}][\p{L}\p{N} .,'&()+-]{0,59})$/u;
const clean = (xs: string[]) => [...new Set(xs.map((x) => x.trim()).filter((x) => SAFE_ITEM.test(x) && !/https?:|www\.|@/i.test(x)))].slice(0, MAX_SUGGESTIONS);

/** Suggested sources are guesses: always `inferred`, capped, and they never replace what the page said. */
export function applySuggestions(draft: Brief, s: Suggestions): Brief {
  const out = { ...draft };
  const inferred = (xs: string[], conf = 0.5) => (clean(xs).length ? { status: "inferred" as const, value: clean(xs), confidence: conf } : { status: "missing" as const });
  out.targetCommunities = inferred(s.targetCommunities);
  out.negativeKeywords = inferred(s.negativeKeywords);
  if (draft.keywords.status === "missing") out.keywords = inferred(s.keywords);
  return out;
}

/**
 * Suggestions that arrive after the Brief was shown. They land on the LATEST saved version and only fill fields that are still
 * `missing`: whatever the founder typed, confirmed or edited meanwhile (or the page said) stays. Returns null when nothing would change.
 */
export function applySuggestionsLate(latest: Brief, s: Suggestions): Brief | null {
  const out = { ...latest } as Brief;
  let changed = false;
  for (const f of ["targetCommunities", "negativeKeywords", "keywords"] as const) {
    if (latest[f].status !== "missing") continue;
    const items = clean(s[f]);
    if (items.length) { out[f] = { status: "inferred", value: items, confidence: 0.5 }; changed = true; }
  }
  return changed ? out : null;
}

/** Stable cache key and tidy URL: no fragment, no tracking params, default ports dropped by URL itself. */
export function normalizeUrl(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim().includes("://") ? raw.trim() : `https://${raw.trim()}`);
  } catch {
    return null;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return null;
  u.hash = "";
  for (const k of [...u.searchParams.keys()]) if (/^(utm_|fbclid$|gclid$|mc_eid$)/i.test(k)) u.searchParams.delete(k);
  return u.toString();
}
