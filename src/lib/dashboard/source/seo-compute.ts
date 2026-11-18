/**
 * Maps the agents server's SEO reply (Search Console totals and rows, grouped crawl issues) onto the SeoView the dashboard reads.
 * Pure. What has no real source yet is left empty or 0: no traffic series, backlinks, devices, countries, cross-channel, search volume, intent, or change against a prior window.
 */
import type { SeoView } from "./types";

type Row = { key: string; clicks: number; impressions: number; ctr: number; position: number };
export type SeoInput = {
  gsc: { siteUrl: string; startDate: string; endDate: string; windowDays: number; pulledAt: string; totals: { clicks: number; impressions: number; ctr: number; position: number }; queries: Row[]; pages: Row[] } | null;
  crawl: { origin: string; finishedAt: string; pages: number; capped: boolean; issues: { kind: string; severity: "error" | "warning" | "info"; count: number; pageUrls: string[] }[] } | null;
};

const SEVERITY = { error: "high", warning: "medium", info: "low" } as const;

/** Plain-language title and fix per issue kind. Fixed copy: the crawl stores no page text. */
const ISSUE_COPY: Record<string, { title: string; action: string }> = {
  http_error: { title: "pages returning an error status", action: "Fix or redirect the failing pages." },
  broken_link: { title: "broken internal links", action: "Update or remove links that point to missing pages." },
  redirect_chain: { title: "redirect chains of more than one hop", action: "Point links straight to the final address." },
  noindex: { title: "pages set to noindex", action: "Confirm these should stay out of search; remove noindex if not." },
  title_missing: { title: "pages without a title", action: "Add a unique title to each page." },
  title_duplicate: { title: "pages sharing a title", action: "Give each page its own title." },
  title_too_short: { title: "pages with a very short title", action: "Expand the title to describe the page." },
  title_too_long: { title: "pages with a title that is too long", action: "Shorten the title so search results do not cut it off." },
  description_missing: { title: "pages without a meta description", action: "Add a short description to each page." },
  description_duplicate: { title: "pages sharing a meta description", action: "Write a distinct description per page." },
  description_too_short: { title: "pages with a very short meta description", action: "Expand the description." },
  description_too_long: { title: "pages with a meta description that is too long", action: "Shorten the description." },
  canonical_missing: { title: "pages without a canonical link", action: "Add a canonical link to each page." },
  canonical_elsewhere: { title: "pages whose canonical points to another page", action: "Check the canonical is intended." },
  h1_missing: { title: "pages without an H1", action: "Add one H1 that names the page topic." },
  h1_multiple: { title: "pages with more than one H1", action: "Keep a single H1 per page." },
  sitemap_missing: { title: "site without a sitemap", action: "Publish a sitemap and list it in robots.txt." },
  x_robots_noindex: { title: "pages hidden from search by a server header", action: "Check the header is intended; remove it if the page should be listed." },
  x_robots_nofollow: { title: "pages whose links are ignored by a server header", action: "Check the header is intended; remove it if the links should count." },
  hreflang_invalid: { title: "pages with an invalid language tag", action: "Use a valid language code, such as en or en-GB." },
  hreflang_no_return: { title: "pages whose language pair does not link back", action: "Add the matching link on the other language page." },
  image_alt_missing: { title: "pages with images missing alt text", action: "Add a short description to each meaningful image." },
};

export function pathOf(url: string): string {
  try {
    const u = new URL(url);
    return `${u.pathname}` || "/";
  } catch {
    return url;
  }
}

export function buildSeo(i: SeoInput): SeoView {
  const g = i.gsc;
  const technical: SeoView["technical"] = (i.crawl?.issues ?? []).map((x, n) => {
    const copy = ISSUE_COPY[x.kind] ?? { title: x.kind.replaceAll("_", " "), action: "Review these pages." };
    const examples = x.pageUrls.map(pathOf);
    return {
      id: `t${n + 1}`, severity: SEVERITY[x.severity], title: `${x.count} ${copy.title}`,
      detail: examples.length > 0 ? `For example: ${examples.join(", ")}.` : "",
      action: copy.action,
    };
  });
  return {
    summary: {
      clicks: g?.totals.clicks ?? 0, clicksChange: 0, impressions: g?.totals.impressions ?? 0, impressionsChange: 0,
      ctr: g?.totals.ctr ?? 0, ctrChange: 0, avgPosition: g?.totals.position ?? 0, avgPositionChange: 0,
      referringDomains: 0, referringDomainsChange: 0, backlinks: 0, backlinksGained: 0, backlinksLost: 0,
    },
    traffic: [],
    keywords: (g?.queries ?? []).map((r) => ({ keyword: r.key, position: r.position, change: 0, volume: 0, intent: "", url: "" })),
    pages: (g?.pages ?? []).map((r) => ({ path: pathOf(r.key), clicks: r.clicks, impressions: r.impressions, ctr: r.ctr, position: r.position, change: 0 })),
    technical,
    backlinks: [], devices: [], countries: [], crossChannel: [],
    coverage: {
      gsc: g ? { siteUrl: g.siteUrl, startDate: g.startDate, endDate: g.endDate, windowDays: g.windowDays, pulledAt: g.pulledAt } : null,
      crawl: i.crawl ? { origin: i.crawl.origin, finishedAt: i.crawl.finishedAt, pages: i.crawl.pages, capped: i.crawl.capped } : null,
    },
  };
}

/** The newest time either source was taken. */
export const seoAsOf = (i: SeoInput): string => [i.gsc?.pulledAt, i.crawl?.finishedAt].filter((x): x is string => !!x).sort().at(-1) ?? "";
