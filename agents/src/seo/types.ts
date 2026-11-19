import { z } from "zod";
import type { AiAccess } from "./ai-access";

/** What the dashboard reads later. Types only here; no UI. */
export const ISSUE_KINDS = [
  "http_error", "broken_link", "redirect_chain", "noindex",
  "title_missing", "title_duplicate", "title_too_short", "title_too_long",
  "description_missing", "description_duplicate", "description_too_short", "description_too_long",
  "canonical_missing", "canonical_elsewhere", "h1_missing", "h1_multiple", "sitemap_missing",
  "x_robots_noindex", "x_robots_nofollow", "hreflang_invalid", "hreflang_no_return", "image_alt_missing",
  "ai_search_bot_blocked", "llms_txt_missing", "robots_txt_unreachable",
] as const;
export type IssueKind = (typeof ISSUE_KINDS)[number];
export type Severity = "error" | "warning" | "info";

export type CrawlIssue = {
  kind: IssueKind;
  severity: Severity;
  /** The page the issue is on (the site address for a site-wide issue). */
  pageUrl: string;
  /** Short machine detail: a target address, a length, a hop count. Never page text. */
  detail?: string;
};

export type CrawledPage = {
  url: string;
  /** Final HTTP status; 0 when no response was read (blocked, timeout, robots). */
  status: number;
  /** Why no page was read, when it was not. */
  failure?: string;
  finalUrl?: string;
  /** Addresses requested before the final one. */
  redirectChain: string[];
  title: string;
  description: string;
  canonical?: string;
  h1Count: number;
  noindex: boolean;
  inSitemap: boolean;
  linkCount: number;
  /** The X-Robots-Tag response header said noindex / nofollow. Crawl-time only: audited on the run, not stored per page. */
  xRobotsNoindex?: boolean;
  xRobotsNofollow?: boolean;
  /** rel=alternate hreflang links the page declares. Crawl-time only. */
  hreflang?: { lang: string; href: string }[];
  /** <img> elements with no alt attribute. Crawl-time only. */
  imagesWithoutAlt?: number;
};

export type SiteCrawl = {
  startUrl: string;
  origin: string;
  startedAt: string;
  finishedAt: string;
  pageCap: number;
  /** True when the cap stopped the crawl with addresses still queued. */
  capped: boolean;
  robotsFound: boolean;
  sitemapUrls: number;
  /** Addresses robots.txt kept us from fetching. */
  blockedByRobots: number;
  pages: CrawledPage[];
  issues: CrawlIssue[];
  counts: Record<Severity, number>;
  /** AI crawler audit (robots.txt per AI bot, llms.txt). Absent on crawls saved before it existed. */
  aiAccess?: AiAccess;
};

export const MAX_PAGE_CAP = 200;
export const crawlInput = z.object({
  startUrl: z.url({ protocol: /^https?$/ }).max(2_000),
  pageCap: z.number().int().min(1).max(MAX_PAGE_CAP).default(50),
  throttleMs: z.number().int().min(0).max(10_000).default(500),
});
export type CrawlInput = z.input<typeof crawlInput>;
