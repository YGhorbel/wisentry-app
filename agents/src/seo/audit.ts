import type { CrawlIssue, CrawledPage, IssueKind, Severity } from "./types";

export const TITLE_MIN = 30;
export const TITLE_MAX = 60;
export const DESCRIPTION_MIN = 70;
export const DESCRIPTION_MAX = 160;

const SEVERITY: Record<IssueKind, Severity> = {
  http_error: "error", broken_link: "error", redirect_chain: "warning", noindex: "info",
  title_missing: "error", title_duplicate: "warning", title_too_short: "info", title_too_long: "info",
  description_missing: "warning", description_duplicate: "warning", description_too_short: "info", description_too_long: "info",
  canonical_missing: "info", canonical_elsewhere: "warning", h1_missing: "warning", h1_multiple: "info", sitemap_missing: "warning",
};
const issue = (kind: IssueKind, pageUrl: string, detail?: string): CrawlIssue => (detail === undefined ? { kind, severity: SEVERITY[kind], pageUrl } : { kind, severity: SEVERITY[kind], pageUrl, detail });

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");
const readPage = (p: CrawledPage) => p.status >= 200 && p.status < 300 && p.failure === undefined;

/**
 * Turns crawled pages into issues. Pure. `links` maps a page address to the same-origin addresses it links to.
 * A page reached only through a redirect to an address already audited is skipped for content checks, so one document is judged once.
 */
export function auditCrawl(input: { origin: string; pages: CrawledPage[]; links: Map<string, string[]>; sitemapFound: boolean }): CrawlIssue[] {
  const out: CrawlIssue[] = [];
  const byUrl = new Map(input.pages.map((p) => [p.url, p]));
  const judged = new Set<string>();
  const content: CrawledPage[] = [];
  for (const p of input.pages) {
    if (p.status >= 400 || (p.status === 0 && p.failure !== undefined && p.failure !== "robots_disallowed")) out.push(issue("http_error", p.url, String(p.status || p.failure)));
    if (p.redirectChain.length >= 2) out.push(issue("redirect_chain", p.url, String(p.redirectChain.length)));
    if (!readPage(p)) continue;
    const key = p.finalUrl ?? p.url;
    if (judged.has(key)) continue;
    judged.add(key);
    content.push(p);
  }

  for (const [from, targets] of input.links) {
    for (const t of targets) {
      const target = byUrl.get(t);
      if (target && (target.status >= 400 || (target.status === 0 && target.failure !== undefined && target.failure !== "robots_disallowed"))) out.push(issue("broken_link", from, t));
    }
  }

  const titles = new Map<string, string[]>();
  const descriptions = new Map<string, string[]>();
  for (const p of content) {
    const at = p.finalUrl ?? p.url;
    if (p.noindex) out.push(issue("noindex", at));
    if (!p.title) out.push(issue("title_missing", at));
    else {
      if (p.title.length < TITLE_MIN) out.push(issue("title_too_short", at, String(p.title.length)));
      if (p.title.length > TITLE_MAX) out.push(issue("title_too_long", at, String(p.title.length)));
      titles.set(norm(p.title), [...(titles.get(norm(p.title)) ?? []), at]);
    }
    if (!p.description) out.push(issue("description_missing", at));
    else {
      if (p.description.length < DESCRIPTION_MIN) out.push(issue("description_too_short", at, String(p.description.length)));
      if (p.description.length > DESCRIPTION_MAX) out.push(issue("description_too_long", at, String(p.description.length)));
      descriptions.set(norm(p.description), [...(descriptions.get(norm(p.description)) ?? []), at]);
    }
    if (!p.canonical) out.push(issue("canonical_missing", at));
    else if (p.canonical !== at) out.push(issue("canonical_elsewhere", at, p.canonical));
    if (p.h1Count === 0) out.push(issue("h1_missing", at));
    else if (p.h1Count > 1) out.push(issue("h1_multiple", at, String(p.h1Count)));
  }
  for (const urls of titles.values()) if (urls.length > 1) for (const u of urls) out.push(issue("title_duplicate", u, String(urls.length)));
  for (const urls of descriptions.values()) if (urls.length > 1) for (const u of urls) out.push(issue("description_duplicate", u, String(urls.length)));
  if (!input.sitemapFound) out.push(issue("sitemap_missing", input.origin));
  return out;
}
