/**
 * A14 lists of AI crawlers and AI assistants. Every entry comes from the vendor's own page, read on 2026-11-17.
 * Only what the page names is listed; nothing is guessed. Purpose is the vendor's stated one, or "other" when
 * the vendor names the bot but states a purpose that is none of training, search or user-fetch.
 *
 * Not listed, with the reason:
 * - Google-Extended: the Google page calls it a robots.txt token only, with no HTTP user agent, so it never shows in a log.
 * - Anthropic Claude-Agent: the support page names it only to point at another article, with no purpose given.
 * - Referrers and utm_source: no vendor page states a referrer host or utm_source for any assistant (issue #101,
 *   read 2026-11-17). AI_REFERRERS values are therefore "observed" in third-party measurements, not vendor-stated,
 *   and each entry says so in `basis`. Tagging is unstable (ChatGPT dropped utm_source about 2026-10-09 and
 *   restored it 2026-10-16; Gemini's "gemini" tag stopped about 2026-09-28), so hosts and utm values are both matched.
 *   Apps strip referrers, so counts are a floor. Callers can pass their own list.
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
  /** "observed": seen in third-party measurements. "vendor": stated on the vendor's own page. */
  basis?: "observed" | "vendor";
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

const SEARCHPILOT = "https://www.searchpilot.com/hubfs/pdfs/ai-traffic-source-reference.pdf";
const r = (vendor: string, assistant: string, hosts: string[], utmSources: string[], sourceUrl: string): ReferrerEntry => ({
  vendor, assistant, hosts, utmSources, sourceUrl, checkedOn: CHECKED, basis: "observed",
});

/**
 * Observed, not vendor-stated (issue #101). Copilot is left out on purpose: only one 3-visit self-test and an
 * unconfirmed regex entry exist, so nothing is verified. DeepSeek and Grok are also absent: Google names them
 * but no host was read.
 */
export const AI_REFERRERS: readonly ReferrerEntry[] = [
  r("OpenAI", "ChatGPT", ["chatgpt.com"], ["chatgpt.com"], "https://llmpulse.ai/data-studies/chatgpt-utm-tracking"),
  r("Perplexity", "Perplexity", ["perplexity.ai"], [], SEARCHPILOT),
  r("Anthropic", "Claude", ["claude.ai"], [], SEARCHPILOT),
  // utm "gemini" was seen from early Sept 2026 and dropped about 2026-09-28; kept so older rows still count.
  r("Google", "Gemini", ["gemini.google.com"], ["gemini"], "https://seroundtable.com/gemini-utm-parameters-42399.html"),
];
