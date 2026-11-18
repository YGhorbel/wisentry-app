/**
 * A14 lists of AI crawlers and AI assistants. Every entry comes from the vendor's own page, read on 2026-11-17.
 * Only what the page names is listed; nothing is guessed. Purpose is the vendor's stated one, or "other" when
 * the vendor names the bot but states a purpose that is none of training, search or user-fetch.
 *
 * Not listed, with the reason:
 * - Google-Extended: the Google page calls it a robots.txt token only, with no HTTP user agent, so it never shows in a log.
 * - Anthropic Claude-Agent: the support page names it only to point at another article, with no purpose given.
 * - Referrers and utm_source: no vendor page readable on 2026-11-17 states a referrer host or utm_source for
 *   ChatGPT, Claude or Perplexity (OpenAI's help pages returned 403; Perplexity's and Anthropic's pages do not mention one).
 *   AI_REFERRERS therefore stays empty until a vendor page is read; callers can pass their own list.
 */
export type CrawlerPurpose = "training" | "search" | "user-fetch" | "other";

export type CrawlerEntry = {
  vendor: string;
  bot: string;
  /** Case-insensitive user agent token. */
  token: string;
  purpose: CrawlerPurpose;
  sourceUrl: string;
  checkedOn: string;
  /** Vendor's published IP range file, for the later ingestion brick. Not fetched here. */
  ipRangesUrl?: string;
};

export type ReferrerEntry = {
  vendor: string;
  assistant: string;
  /** Referrer hosts, lowercase, matched exactly or as a parent of the referrer host. */
  hosts: string[];
  /** utm_source values, lowercase. */
  utmSources: string[];
  sourceUrl?: string;
  checkedOn?: string;
};

const CHECKED = "2026-11-17";
const OPENAI = "https://developers.openai.com/api/docs/bots";
const ANTHROPIC = "https://support.claude.com/en/articles/8896518-does-anthropic-crawl-data-from-the-web-and-how-can-site-owners-block-the-crawler";
const PERPLEXITY = "https://docs.perplexity.ai/guides/bots";
const GOOGLE = "https://developers.google.com/search/docs/crawling-indexing/google-common-crawlers";

const c = (vendor: string, bot: string, purpose: CrawlerPurpose, sourceUrl: string, ipRangesUrl?: string): CrawlerEntry => ({
  vendor, bot, token: bot.toLowerCase(), purpose, sourceUrl, checkedOn: CHECKED, ...(ipRangesUrl ? { ipRangesUrl } : {}),
});

export const AI_CRAWLERS: readonly CrawlerEntry[] = [
  c("OpenAI", "GPTBot", "training", OPENAI, "https://openai.com/gptbot.json"),
  c("OpenAI", "OAI-SearchBot", "search", OPENAI, "https://openai.com/searchbot.json"),
  c("OpenAI", "ChatGPT-User", "user-fetch", OPENAI, "https://openai.com/chatgpt-user.json"),
  c("OpenAI", "OAI-AdsBot", "other", OPENAI, "https://openai.com/adsbot.json"),
  c("Anthropic", "ClaudeBot", "training", ANTHROPIC, "https://claude.com/crawling/bots.json"),
  c("Anthropic", "Claude-User", "user-fetch", ANTHROPIC, "https://claude.com/crawling/bots.json"),
  c("Anthropic", "Claude-SearchBot", "search", ANTHROPIC, "https://claude.com/crawling/bots.json"),
  c("Perplexity", "PerplexityBot", "search", PERPLEXITY, "https://www.perplexity.ai/perplexitybot.json"),
  c("Perplexity", "Perplexity-User", "user-fetch", PERPLEXITY, "https://www.perplexity.ai/perplexity-user.json"),
  c("Google", "Google-CloudVertexBot", "other", GOOGLE),
];

export const AI_REFERRERS: readonly ReferrerEntry[] = [];
