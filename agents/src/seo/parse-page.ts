import { parse } from "node-html-parser";

export type ParsedPage = {
  title: string;
  description: string;
  /** Absolute canonical address, when the page names one. */
  canonical: string | undefined;
  h1Count: number;
  noindex: boolean;
  /** Same-origin page links, absolute, without fragments, in document order, no duplicates. */
  links: string[];
};

const ASSET = /\.(?:png|jpe?g|gif|webp|avif|svg|ico|css|js|mjs|json|xml|pdf|zip|gz|mp4|mp3|woff2?|ttf|eot)$/i;
const squash = (s: string) => s.replace(/\s+/g, " ").trim();
const MAX_LINKS = 500;

/** Reads the SEO-relevant parts of one HTML page. Pure: no network. */
export function parsePage(html: string, base: URL): ParsedPage {
  const root = parse(html);
  const title = squash(root.querySelector("title")?.text ?? "");
  const description = squash(root.querySelector('meta[name="description" i]')?.getAttribute("content") ?? "");
  let canonical: string | undefined;
  const href = root.querySelector('link[rel="canonical" i]')?.getAttribute("href")?.trim();
  if (href) {
    try {
      canonical = new URL(href, base).toString();
    } catch {
      canonical = undefined;
    }
  }
  const noindex = root.querySelectorAll("meta").some((m) => /^(?:robots|googlebot)$/i.test(m.getAttribute("name") ?? "") && /(?:^|[\s,])noindex(?:$|[\s,])/i.test(m.getAttribute("content") ?? ""));
  const links: string[] = [];
  const seen = new Set<string>();
  for (const a of root.querySelectorAll("a[href]")) {
    if (links.length >= MAX_LINKS) break;
    let u: URL;
    try {
      u = new URL(a.getAttribute("href")!.trim(), base);
    } catch {
      continue;
    }
    if ((u.protocol !== "http:" && u.protocol !== "https:") || u.origin !== base.origin || ASSET.test(u.pathname)) continue;
    u.hash = "";
    const s = u.toString();
    if (!seen.has(s)) {
      seen.add(s);
      links.push(s);
    }
  }
  return { title, description, canonical, h1Count: root.querySelectorAll("h1").length, noindex, links };
}
