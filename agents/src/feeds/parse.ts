/**
 * RSS and Atom parsing, and the funding-title helper, ported to TypeScript from career-ops `company-funded.mjs`
 * (`parseRssItems`, `extractFundingDetails`, `xmlText`). Pure: no network, no clock.
 *
 * MIT License. Copyright (c) 2026 Santiago Fernández de Valderrama (career-ops). The licence text ships with that project; the
 * notice is kept here as the licence requires. Changed from the original: typed, no job or company candidate scoring, and every
 * item carries a day (YYYY-MM-DD) rather than a Date.
 */
export type FeedItem = { title: string; url: string; publishedDay?: string; text: string; categories: string[] };
export type EventKind = "funding" | "launch" | "pricing" | "other" | "page_change";

const compact = (s: string): string => s.replace(/\s+/g, " ").trim();
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") { const n = e[1]!.toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : m; }
    return NAMED[e.toLowerCase()] ?? m;
  });
}
const cdata = (s: string): string => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1");
/** Text of an XML value: CDATA unwrapped, entities decoded (twice, because feeds often escape their HTML), tags removed, whitespace folded. */
export function xmlText(raw: string): string {
  const once = decodeEntities(cdata(raw));
  const twice = /&[a-z#0-9]+;/i.test(once) ? decodeEntities(once) : once;
  return compact(twice.replace(/<[^>]*>/g, " "));
}
const esc = (s: string): string => s.replace(/[.*+?^${}()|[\]\\:]/g, "\\$&");
function tagValue(xml: string, names: string[]): string {
  for (const name of names) {
    const m = new RegExp(`<${esc(name)}\\b[^>]*>([\\s\\S]*?)<\\/${esc(name)}>`, "i").exec(xml);
    if (m?.[1]) return xmlText(m[1]);
  }
  return "";
}
const attrValue = (xml: string, tag: string, attr: string): string => xmlText(new RegExp(`<${tag}\\b[^>]*\\b${attr}=["']([^"']+)["'][^>]*>`, "i").exec(xml)?.[1] ?? "");
/** An Atom entry may have several links; prefer the alternate one. */
function atomLink(block: string): string {
  const links = [...block.matchAll(/<link\b([^>]*)>/gi)].map((m) => m[1]!);
  const alt = links.find((a) => /rel=["']alternate["']/i.test(a)) ?? links.find((a) => !/rel=/i.test(a)) ?? links[0];
  return xmlText(/href=["']([^"']+)["']/i.exec(alt ?? "")?.[1] ?? "");
}
function dayOf(raw: string): string | undefined {
  const t = Date.parse(compact(raw));
  return Number.isNaN(t) ? undefined : new Date(t).toISOString().slice(0, 10);
}
const httpUrl = (u: string): string => { try { const x = new URL(u); return x.protocol === "http:" || x.protocol === "https:" ? x.toString() : ""; } catch { return ""; } };

/** Items of an RSS (`<item>`) or Atom (`<entry>`) document. An item with no title and no usable link is dropped; a link that is not http(s) is dropped from the item. */
export function parseFeed(xml: string): FeedItem[] {
  const raw = String(xml || "");
  const out: FeedItem[] = [];
  for (const m of [...raw.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi), ...raw.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)]) {
    const block = m[1]!;
    const title = tagValue(block, ["title"]);
    const description = tagValue(block, ["description", "summary", "content:encoded", "content"]);
    const url = httpUrl(compact(tagValue(block, ["link"])) || atomLink(block) || attrValue(block, "link", "href"));
    if (!title && !url) continue;
    const categories = [...block.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)].map((c) => xmlText(c[1]!)).filter(Boolean);
    out.push({ title, url, publishedDay: dayOf(tagValue(block, ["pubDate", "published", "updated", "dc:date"])), text: compact(`${title}. ${description}`), categories });
  }
  return out;
}

/** The amount and the round named in a text, for example "$5M" and "Series A". Empty strings when absent. */
export function extractFundingDetails(text: string): { amount: string; round: string } {
  const raw = xmlText(text);
  const amount = /\$[\d,.]+(?:\.\d+)?\s*(?:billion|million|bn|m|b|k)?/i.exec(raw)?.[0] ?? "";
  const round = /\b(?:pre-seed|seed|series\s+[a-h]|strategic|venture|growth)\b/i.exec(raw)?.[0] ?? "";
  return { amount: compact(amount), round: round ? round.replace(/\s+/g, " ").replace(/\bseries\b/i, "Series") : "" };
}

const FUNDING = /\b(raises?|raised|funding|funded|series\s+[a-h]|seed round|pre-seed|valuation|valued at|investment round)\b/i;
const LAUNCH = /\b(launch(?:es|ed)?|unveils?|introduc(?:es|ed)|announces? (?:a |the )?new|rolls? out|releases?|debuts?)\b/i;
const PRICING = /\b(price (?:increase|cut|drop|change)|pricing (?:change|update|plan)|raises? prices?|cuts? prices?|free plan|new pricing|subscription (?:price|cost))\b/i;
/** A coarse kind for a market event, from words in the title and summary. Pricing is checked before funding because "raises prices" is not a funding round. */
export function classifyEvent(text: string): EventKind {
  if (PRICING.test(text)) return "pricing";
  if (FUNDING.test(text)) return "funding";
  if (LAUNCH.test(text)) return "launch";
  return "other";
}
