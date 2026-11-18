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
const ISSUE_COPY: Record<string, { title: string; action: string; label?: string; help?: string }> = {
  http_error: { title: "pages returning an error status", action: "Fix or redirect the failing pages.", label: "Page errors", help: "The page did not load, so visitors and search engines cannot see it." },
  broken_link: { title: "broken internal links", action: "Update or remove links that point to missing pages.", label: "Broken links", help: "A link on your site points to a page that does not load, which sends visitors to a dead end." },
  redirect_chain: { title: "redirect chains of more than one hop", action: "Point links straight to the final address.", label: "Redirect chains", help: "The link passes through two or more redirects before the page, which slows it down." },
  noindex: { title: "pages set to noindex", action: "Confirm these should stay out of search; remove noindex if not.", label: "Hidden from search", help: "This page tells search engines not to list it. Fine if intended, a problem if not." },
  title_missing: { title: "pages without a title", action: "Add a unique title to each page.", label: "Missing title", help: "The page has no title, so search results have nothing clear to show for it." },
  title_duplicate: { title: "pages sharing a title", action: "Give each page its own title.", label: "Duplicate titles", help: "Several pages share one title, so search engines and people cannot tell them apart." },
  title_too_short: { title: "pages with a very short title", action: "Expand the title to describe the page.", label: "Short title", help: "The title is under 30 characters, so it may not say what the page is about." },
  title_too_long: { title: "pages with a title that is too long", action: "Shorten the title so search results do not cut it off.", label: "Long title", help: "The title is over 60 characters, so search results may cut it off." },
  description_missing: { title: "pages without a meta description", action: "Add a short description to each page.", label: "Missing description", help: "The page has no meta description, so search engines pick the snippet text for you." },
  description_duplicate: { title: "pages sharing a meta description", action: "Write a distinct description per page.", label: "Duplicate descriptions", help: "Several pages share one meta description, so their search snippets look the same." },
  description_too_short: { title: "pages with a very short meta description", action: "Expand the description.", label: "Short description", help: "The description is under 70 characters, so it may not explain the page." },
  description_too_long: { title: "pages with a meta description that is too long", action: "Shorten the description.", label: "Long description", help: "The description is over 160 characters, so search results may cut it off." },
  canonical_missing: { title: "pages without a canonical link", action: "Add a canonical link to each page.", label: "Missing canonical", help: "The page does not name its main address, so search engines have to guess when copies exist." },
  canonical_elsewhere: { title: "pages whose canonical points to another page", action: "Check the canonical is intended.", label: "Canonical points away", help: "The page names a different address as its main one, so search engines may list that one instead." },
  h1_missing: { title: "pages without an H1", action: "Add one H1 that names the page topic.", label: "Missing H1", help: "The page has no main heading, so visitors and search engines miss its topic." },
  h1_multiple: { title: "pages with more than one H1", action: "Keep a single H1 per page.", label: "Several H1s", help: "The page has more than one main heading, which blurs what it is about." },
  sitemap_missing: { title: "site without a sitemap", action: "Publish a sitemap and list it in robots.txt.", label: "Missing sitemap", help: "No sitemap was found, so search engines have no list of your pages to work from." },
  x_robots_noindex: { title: "pages hidden from search by a server header", action: "Check the header is intended; remove it if the page should be listed.", label: "Hidden by header", help: "The server sends a header telling search engines not to list this page, even if the page itself looks fine." },
  x_robots_nofollow: { title: "pages whose links are ignored by a server header", action: "Check the header is intended; remove it if the links should count.", label: "Links not followed", help: "The server sends a header telling search engines to ignore the links on this page." },
  hreflang_invalid: { title: "pages with an invalid language tag", action: "Use a valid language code, such as en or en-GB.", label: "Invalid language tag", help: "A language or region code on this page is not valid, so search engines may ignore it." },
  hreflang_no_return: { title: "pages whose language pair does not link back", action: "Add the matching link on the other language page.", label: "Missing return link", help: "This page points to another language version, but that page does not point back, so the pair may be ignored." },
  image_alt_missing: { title: "pages with images missing alt text", action: "Add a short description to each meaningful image.", label: "Images without alt text", help: "Some images have no alt text, so screen readers and search engines cannot tell what they show." },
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
      action: copy.action, label: copy.label, help: copy.help,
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
