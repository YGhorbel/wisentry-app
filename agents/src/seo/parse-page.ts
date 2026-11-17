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
  /** rel=alternate hreflang links, in document order; `href` is absolute, `lang` is as written. */
  hreflang: { lang: string; href: string }[];
  /** <img> elements with no alt attribute at all (alt="" marks a decorative image and is not counted). */
  imagesWithoutAlt: number;
};

const VALUE_DIRECTIVES = new Set(["max-snippet", "max-image-preview", "max-video-preview", "unavailable_after"]);

/** Reads an X-Robots-Tag header value. Directives for another named crawler are ignored; `none` means noindex and nofollow. */
export function parseXRobots(value: string | undefined): { noindex: boolean; nofollow: boolean } {
  const out = { noindex: false, nofollow: false };
  let agent: string | undefined; // a named crawler applies to the directives after it
  for (const part of (value ?? "").toLowerCase().split(",")) {
    const m = /^\s*(?:([a-z0-9_-]+)\s*:\s*)?([a-z-]+)/.exec(part);
    if (!m) continue;
    if (m[1] !== undefined && !VALUE_DIRECTIVES.has(m[1])) agent = m[1];
    if (agent !== undefined && agent !== "googlebot") continue;
    if (m[2] === "noindex" || m[2] === "none") out.noindex = true;
    if (m[2] === "nofollow" || m[2] === "none") out.nofollow = true;
  }
  return out;
}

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
  const hreflang: { lang: string; href: string }[] = [];
  for (const l of root.querySelectorAll("link[hreflang]")) {
    if (hreflang.length >= MAX_LINKS) break;
    if (!/(?:^|\s)alternate(?:\s|$)/i.test(l.getAttribute("rel") ?? "")) continue;
    const h = l.getAttribute("href")?.trim();
    if (!h) continue;
    try {
      hreflang.push({ lang: (l.getAttribute("hreflang") ?? "").trim(), href: new URL(h, base).toString() });
    } catch {
      continue;
    }
  }
  const imagesWithoutAlt = root.querySelectorAll("img").filter((i) => i.getAttribute("alt") === undefined).length;
  return { title, description, canonical, h1Count: root.querySelectorAll("h1").length, noindex, links, hreflang, imagesWithoutAlt };
}
