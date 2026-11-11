import { emptyBrief, type Brief, type Extraction } from "./schema";

const MIN_QUOTE_CHARS = 8;
// Name-like fields must appear inside their own quote, so a real-but-unrelated quote cannot vouch for an attacker's value.
const ENTITY_FIELDS = new Set<string>(["product", "competitors"]);
const MAX_SUGGESTIONS = 8;

export function normalizeForQuote(s: string): string {
  return s.replace(/[‘’‚′]/g, "'").replace(/[“”„″]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
}

const FIELDS = ["product", "oneLiner", "audience", "problem", "competitors", "keywords", "countries"] as const;

/** Deterministic guard against invented fields: an observed field must quote text that is really on the page. */
export function verifyQuotes(extraction: Extraction, pageText: string): { extraction: Extraction; invented: string[] } {
  const haystack = normalizeForQuote(pageText);
  const out = { ...extraction } as Record<string, unknown>;
  const invented: string[] = [];
  for (const f of FIELDS) {
    const field = extraction[f];
    if (field.status !== "observed") continue;
    const q = normalizeForQuote(field.quote ?? "");
    const values = (Array.isArray(field.value) ? field.value : [field.value]).map((v) => normalizeForQuote(String(v ?? "")));
    const tooShort = q.length < MIN_QUOTE_CHARS && !values.every((v) => v === q);
    const valueNotInQuote = ENTITY_FIELDS.has(f) && !values.every((v) => v !== "" && q.includes(v));
    if (tooShort || !haystack.includes(q) || valueNotInQuote) {
      out[f] = { status: "missing" };
      invented.push(f);
    }
  }
  return { extraction: out as Extraction, invented };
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
