const MAX_LOCS = 5_000;

/** Sitemap addresses named in robots.txt (comments ignored, any letter case). */
export function robotsSitemaps(robotsTxt: string): string[] {
  const out: string[] = [];
  for (const raw of robotsTxt.split(/\r?\n/)) {
    const m = raw.replace(/#.*/, "").trim().match(/^sitemap\s*:\s*(\S+)$/i);
    if (m) out.push(m[1]!);
  }
  return out;
}

/** Reads a sitemap or a sitemap index. Anything else gives an empty urlset. No XML library: only <loc> text is read. */
export function parseSitemap(xml: string): { kind: "urlset" | "index"; locs: string[] } {
  const kind = /<sitemapindex[\s>]/i.test(xml) ? "index" : "urlset";
  const locs: string[] = [];
  for (const m of xml.matchAll(/<loc>\s*([^<]*?)\s*<\/loc>/gi)) {
    if (locs.length >= MAX_LOCS) break;
    const v = m[1]!.replace(/&amp;/g, "&");
    if (v) locs.push(v);
  }
  return { kind, locs };
}
