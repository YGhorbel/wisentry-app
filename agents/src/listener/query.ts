import type { Brief } from "../brief/schema";
import { sha256 } from "./post";
import type { SearchQuery } from "./sources/types";

/** Query builder (D03). Rules from 04-build-order.md 3.2: buyer wording, 2 to 4 words, first-person questions, negatives for self-promotion. */
export const SELF_PROMO_NEGATIVES = ["we help", "dm me", "check out my", "i built", "i made", "our app", "my app", "launching", "promo code"] as const;

const MAX_WORDS = 4;
const usable = (s: string): boolean => s === "observed" || s === "inferred" || s === "confirmed";
const list = (f: { status: string; value?: string[] }): string[] => (usable(f.status) && Array.isArray(f.value) ? f.value : []);
const words = (s: string): string[] => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}' -]/gu, " ").split(/\s+/).filter(Boolean);

export function buildQueries(brief: Brief, opts: { perSource?: number; plain?: boolean } = {}): { queries: SearchQuery[]; negatives: string[] } {
  const perSource = Math.max(5, Math.min(10, opts.perSource ?? 8));
  const banned = [brief.product, ...[brief.competitors]].flatMap((f) => (usable(f.status) ? (Array.isArray(f.value) ? f.value : [f.value as string]) : []))
    .map((s) => s.normalize("NFKC").toLowerCase().trim()).filter((s) => s.length > 1);
  const keywords = list(brief.keywords).map((k) => words(k).join(" ")).filter((k) => k && !banned.some((b) => k.includes(b)));

  const communities: (string | undefined)[] = list(brief.targetCommunities)
    .map((c) => c.trim().toLowerCase().replace(/^\/?r\//, ""))
    .filter((c) => /^[a-z0-9_]{2,40}$/.test(c))
    .map((c) => `r/${c}`);
  // `plain` also adds community-free queries, for sources that are not communities (a target community names a community-type source only).
  if (communities.length === 0 || opts.plain) communities.push(undefined);

  const texts: { text: string; intent: SearchQuery["intent"] }[] = [];
  const seen = new Set<string>();
  const add = (text: string, intent: SearchQuery["intent"]) => {
    const n = text.split(/\s+/).length;
    if (n < 2 || n > MAX_WORDS || seen.has(text)) return;
    seen.add(text);
    texts.push({ text, intent });
  };
  for (const kw of keywords) {
    const w = kw.split(" ");
    add(w.slice(0, MAX_WORDS).join(" "), "mention");
    add(`best ${w.slice(0, 2).join(" ")}${w.slice(0, 2).includes("app") ? "" : " app"}`, "pain");
    add(`anyone tried ${w.slice(0, 2).join(" ")}`, "pain");
    add(`how do i ${w.slice(0, 1).join(" ")}`, "pain");
  }

  const queries: SearchQuery[] = [];
  for (const community of communities) {
    for (const t of texts.slice(0, perSource)) {
      queries.push({ text: t.text, community, intent: t.intent, hash: sha256(`${community ?? ""}\0${t.text}`) });
    }
  }
  const negatives = [...new Set([...list(brief.negativeKeywords).map((n) => n.normalize("NFKC").toLowerCase().trim()), ...SELF_PROMO_NEGATIVES])].filter(Boolean);
  return { queries, negatives };
}
