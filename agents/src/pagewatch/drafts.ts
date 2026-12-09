import { PAGE_KINDS, type PageKind } from "./presets";

/**
 * One suggested reply per competitor page change, from a fixed template (#177 item 3, v0). No model call: the text is keyed by the
 * page kind and the change type, and only the competitor's name is filled in. Every reply is a draft: nothing here sends, posts or
 * emails it. The templates hold no numbers or claims about the user's product, so a draft never invents a fact.
 */
export const CHANGE_TYPES = ["price", "new_text"] as const;
export type ChangeType = (typeof CHANGE_TYPES)[number];
export type DraftReply = { templateKey: string; text: string; status: "draft" };

const MONEY = /[$€£¥]|\b(usd|eur|gbp)\b|\d+\s*(\/|per|a)\s*(mo|month|year|yr|user|seat)\b|\bper (month|year|user|seat)\b/i;

/** "price" when a pricing page gained text with money or a per-period price; anything else is "new_text". */
export function changeTypeOf(kind: PageKind, addedQuotes: readonly string[]): ChangeType {
  return kind === "pricing" && addedQuotes.some((q) => MONEY.test(q)) ? "price" : "new_text";
}

const TEMPLATES: Record<PageKind, Record<ChangeType, string>> = {
  pricing: {
    price: "{name} changed its prices. Check that our pricing page answers the same question in one line, and note what a buyer gets from us at our price. Review before you use it.",
    new_text: "{name} added text to its pricing page. Read what it now promises and decide if our pricing page needs one line that answers it. Review before you use it.",
  },
  changelog: {
    price: "{name} posted a release note. Note what it ships and whether our next update or a help page should answer it. Review before you use it.",
    new_text: "{name} posted a release note. Note what it ships and whether our next update or a help page should answer it. Review before you use it.",
  },
  homepage: {
    price: "{name} changed its homepage message. Compare its new headline with ours and write one line on how we differ, in our own words. Review before you use it.",
    new_text: "{name} changed its homepage message. Compare its new headline with ours and write one line on how we differ, in our own words. Review before you use it.",
  },
  integrations: {
    price: "{name} lists new integrations. Check whether our buyers ask for the same tools and, if so, say plainly which ones we work with. Review before you use it.",
    new_text: "{name} lists new integrations. Check whether our buyers ask for the same tools and, if so, say plainly which ones we work with. Review before you use it.",
  },
  other: {
    price: "{name} changed a watched page. Read the new text and decide if one of our pages should answer it. Review before you use it.",
    new_text: "{name} changed a watched page. Read the new text and decide if one of our pages should answer it. Review before you use it.",
  },
};

export const TEMPLATE_KEYS: readonly string[] = PAGE_KINDS.flatMap((k) => CHANGE_TYPES.map((t) => `${k}.${t}`));
const MAX_NAME = 80;

/** The one drafted reply for a change. The name is the competitor name the user tracks, trimmed; it never carries page text. */
export function draftReply(kind: PageKind, type: ChangeType, name: string): DraftReply {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, MAX_NAME).trim() || "This competitor";
  return { templateKey: `${kind}.${type}`, text: TEMPLATES[kind][type].replace("{name}", clean), status: "draft" };
}
