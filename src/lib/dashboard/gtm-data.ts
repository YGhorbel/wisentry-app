import type { AiAccessView, CompetitorChangesView, PageWatchView, PromptResearchView } from "./source/gtm-types";

/** SAMPLE data for the GTM dashboard views. Illustrative only: example.com hosts, not a real site, crawl, prompt list or watch. */

export const SAMPLE_AI_ACCESS: AiAccessView = {
  runId: "cr_sample00000000000000",
  origin: "https://shop.example.com",
  finishedAt: "2026-11-16T10:00:00.000Z",
  robots: "found",
  bots: [
    { bot: "GPTBot", vendor: "OpenAI", purpose: "training", state: "blocked", pagesBlocked: 4, pagesChecked: 4 },
    { bot: "OAI-SearchBot", vendor: "OpenAI", purpose: "search", state: "allowed", pagesBlocked: 0, pagesChecked: 4 },
    { bot: "ChatGPT-User", vendor: "OpenAI", purpose: "user-fetch", state: "allowed", pagesBlocked: 0, pagesChecked: 4 },
    { bot: "PerplexityBot", vendor: "Perplexity", purpose: "search", state: "partial", pagesBlocked: 1, pagesChecked: 4 },
    { bot: "Google-Extended", vendor: "Google", purpose: "training", state: "allowed", pagesBlocked: 0, pagesChecked: 4 },
  ],
  llms: { state: "missing" },
  evidence: {
    noLogData: false,
    bots: [
      { bot: "GPTBot", claimed: 12, verified: 5, daysSeen: 3, lastDay: "2026-11-14", blockedButCrawling: true },
      { bot: "OAI-SearchBot", claimed: 20, verified: 20, daysSeen: 9, lastDay: "2026-11-16", blockedButCrawling: false },
    ],
  },
};

export const SAMPLE_PROMPT_RESEARCH: PromptResearchView = {
  pullId: "pull_sample",
  ranked: [
    { rank: 1, promptId: "sample_p1", text: "best vitamin c serum for sensitive skin", source: "search_console", enabled: true, impressions: 4200, clicks: 130, signal: "search_console" },
    { rank: 2, promptId: "sample_p2", text: "sample serum vs sample rival", source: "brief", enabled: true, impressions: 880, clicks: 40, signal: "search_console" },
    { rank: 3, promptId: "sample_p3", text: "gentle retinol for beginners", source: "suggested", enabled: false, impressions: 0, clicks: 0, signal: "none" },
  ],
};

export const SAMPLE_PAGE_WATCHES: PageWatchView = {
  watches: [
    { id: "pw_sample0000000000000a", entityId: "sample_rival", url: "https://rival.example.com/pricing", status: "active", lastCheckedAt: "2026-11-17T08:00:00.000Z", truncated: false },
    { id: "pw_sample0000000000000b", entityId: "sample_rival", url: "https://rival.example.com/features", status: "js_shell", lastCheckedAt: "2026-11-17T08:00:00.000Z" },
  ],
};

/** Two SAMPLE changes on the sample watches above. The drafts follow the agents templates (no numbers, no claims) and are never sent. */
export const SAMPLE_COMPETITOR_CHANGES: CompetitorChangesView = {
  days: 30,
  changes: [
    {
      eventId: "evt_sample0000000000000a", watchId: "pw_sample0000000000000a", entityId: "sample_rival", competitor: "Sample Rival",
      page: "https://rival.example.com/pricing", kind: "pricing", day: "2026-11-17",
      summary: '[SAMPLE] New text on the pricing page: "Pro plan now billed per seat each month."', changeType: "price",
      draft: { templateKey: "pricing.price", text: "Sample Rival changed its prices. Check that our pricing page answers the same question in one line, and note what a buyer gets from us at our price. Review before you use it.", status: "draft" },
      sourceUrl: "https://rival.example.com/pricing", evidenceIds: [],
    },
    {
      eventId: "evt_sample0000000000000b", watchId: "pw_sample0000000000000b", entityId: "sample_rival", competitor: "Sample Rival",
      page: "https://rival.example.com/features", kind: "other", day: "2026-11-12",
      summary: '[SAMPLE] New text on the watched page: "Now with a shared team inbox."', changeType: "new_text",
      draft: { templateKey: "other.new_text", text: "Sample Rival changed a watched page. Read the new text and decide if one of our pages should answer it. Review before you use it.", status: "draft" },
      sourceUrl: "https://rival.example.com/features", evidenceIds: [],
    },
  ],
};
