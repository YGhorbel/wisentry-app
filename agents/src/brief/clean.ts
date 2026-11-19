import { parse, type HTMLElement } from "node-html-parser";

export const MAX_TEXT_CHARS = 12_000;
const MIN_VISIBLE_CHARS = 300;

export type CleanPage = { title: string; lang?: string; text: string; truncated: boolean; jsShell: boolean };

const DROP_TAGS = ["script", "style", "noscript", "template", "svg", "iframe", "canvas", "nav", "head", "object", "embed"];
// Block-level elements end a line for the reader, so their text must not run into the next block ("A.</p><p>B." is "A. B.", not "A.B.").
const BLOCK_TAGS = ["p", "div", "li", "ul", "ol", "dl", "dt", "dd", "h1", "h2", "h3", "h4", "h5", "h6", "br", "hr", "section", "article", "aside", "header", "footer", "main", "blockquote", "pre", "figure", "figcaption", "table", "thead", "tbody", "tfoot", "tr", "td", "th", "caption", "form", "fieldset", "address", "details", "summary", "legend", "option"];
const HIDDEN_STYLE = /display\s*:\s*none|visibility\s*:\s*(?:hidden|collapse)|font-size\s*:\s*0(?![.\d])|(?:left|right|top|bottom|text-indent)\s*:\s*-\d{3,}|(?:height|width|max-height|max-width)\s*:\s*0(?![.\d])|clip(?:-path)?\s*:\s*(?:rect\(0|inset\(50%|circle\(0)|transform\s*:[^;]*scale\(0\)|color\s*:\s*transparent/i;
// Zero-width, bidi controls, BOM, and the Unicode tag block (used to smuggle invisible ASCII).
const INVISIBLE = /[​-‏‪-‮⁠-⁤⁦-⁩﻿︀-️]|[\u{E0000}-\u{E007F}\u{E0100}-\u{E01EF}]|[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f]/gu;

// NFKC first: fullwidth look-alikes (＜/page＞) become their plain forms before any scan or delimiter escape.
const tidy = (s: string) => s.normalize("NFKC").replace(INVISIBLE, "").replace(/\s+/g, " ").trim();

function headOf(root: HTMLElement) {
  const meta = (sel: string) => tidy(root.querySelector(sel)?.getAttribute("content") ?? "");
  return {
    title: tidy(root.querySelector("title")?.text ?? ""),
    lang: root.querySelector("html")?.getAttribute("lang")?.trim() || undefined,
    head: [meta('meta[name="description"]'), meta('meta[property="og:title"]'), meta('meta[property="og:description"]')].filter(Boolean),
  };
}

/** opacity at or below 5% is invisible; anything higher (1, 0.5, 0.9) is visible text. */
function nearlyTransparent(style: string): boolean {
  const m = style.match(/(?:^|[;\s])opacity\s*:\s*([0-9]*\.?[0-9]+)/i);
  return m !== null && parseFloat(m[1]) <= 0.05;
}

function isHidden(el: HTMLElement): boolean {
  const style = el.getAttribute("style") ?? "";
  return el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" || HIDDEN_STYLE.test(style) || nearlyTransparent(style);
}

/** Reduce a page to the text a visitor would read. Hidden and invisible text never reaches a model. */
export function cleanHtml(html: string): CleanPage {
  const root = parse(html, { comment: false, blockTextElements: { script: false, style: false, noscript: false, pre: true } });
  const { title, lang, head } = headOf(root);

  const body = root.querySelector("body") ?? root;
  for (const tag of DROP_TAGS) for (const el of body.querySelectorAll(tag)) el.remove();
  // Closed <dialog> content is not shown. Closed <details> (FAQ accordions) is KEPT on purpose: it is one click away for a visitor and
  // is where "what is X?" answers live; it still passes the injection scan and the model detector like everything else.
  for (const d of body.querySelectorAll("dialog:not([open])")) d.remove();
  for (const el of body.querySelectorAll("*")) if (isHidden(el as HTMLElement)) el.remove();
  const alts = body.querySelectorAll("img[alt]").map((i) => tidy(i.getAttribute("alt") ?? "")).filter((a) => a.length > 2);
  for (const el of body.querySelectorAll(BLOCK_TAGS.join(","))) { el.insertAdjacentHTML("beforebegin", " "); el.insertAdjacentHTML("afterend", " "); }
  const visible = tidy(body.text);

  const parts = [title, ...head, ...alts, visible].filter(Boolean);
  const seen = new Set<string>();
  const unique = parts.filter((p) => (seen.has(p) ? false : (seen.add(p), true)));
  let text = unique.join("\n");
  const truncated = text.length > MAX_TEXT_CHARS;
  if (truncated) text = text.slice(0, MAX_TEXT_CHARS);
  return { title, lang, text, truncated, jsShell: visible.length < MIN_VISIBLE_CHARS };
}

/**
 * For pages rendered in a real browser: the body text is what the browser says a visitor can see (so text hidden by a
 * stylesheet class is already gone); title, description and language still come from the HTML.
 */
export function cleanRendered(html: string, visibleText: string): CleanPage {
  const { title, lang, head } = headOf(parse(html, { comment: false }));
  const visible = tidy(visibleText);
  const seen = new Set<string>();
  let text = [title, ...head, visible].filter((p) => p && !seen.has(p) && (seen.add(p), true)).join("\n");
  const truncated = text.length > MAX_TEXT_CHARS;
  if (truncated) text = text.slice(0, MAX_TEXT_CHARS);
  return { title, lang, text, truncated, jsShell: visible.length < MIN_VISIBLE_CHARS };
}
