import {
  ANSWERS,
  CITATION_CATEGORIES, CITATION_CONTENT_GAPS, CITATION_DOMAINS, CITATION_GOOGLE_SHOPPING, CITATION_PAGE_TYPES, CITATION_SUBREDDITS, CITATION_URLS, CITATION_WHATS_CHANGED,
  FANOUT, FANOUT_STATS, FANOUT_TERMS, FANOUT_TOP_QUERIES, FANOUT_WORD_CHANGES, OPPORTUNITIES,
  citationCategoryTrend, citationPageTypeTrend, citationTrend,
} from "../content";
import { BRAND, COMPETITORS, MODELS, PROMPTS, TAGS, snapshot } from "../data";
import { CROSS_CHANNEL, SEO_BACKLINKS, SEO_COUNTRIES, SEO_DEVICES, SEO_KEYWORDS, SEO_PAGES, SEO_SUMMARY, SEO_TECHNICAL, SEO_TRAFFIC_SERIES } from "../seo-data";
import { SAMPLE_MONITOR_AS_OF, sampleMonitorAlerts } from "../monitor-view";
import { SAMPLE_AI_ACCESS, SAMPLE_COMPETITOR_CHANGES, SAMPLE_PAGE_WATCHES, SAMPLE_PROMPT_RESEARCH } from "../gtm-data";
import { shareOfVoiceEntries } from "../share-of-voice";
import { promptVisibilityRows, visibilityTotals } from "../visibility";
import { sampleWonLost } from "../won-lost";
import type { CoreView, DashboardSource, Sourced } from "./types";

const ok = <T>(data: T): Sourced<T> => ({ status: "ok", mode: "sample", isSample: true, asOf: BRAND.lastUpdatedAt, data });

const core = (): CoreView => ({ brand: BRAND, models: MODELS.map((m) => ({ id: m.id, label: m.label })), competitors: COMPETITORS });

/** Today's sample data behind the contract. Same numbers as the direct imports, every time. */
export const sampleSource: DashboardSource = {
  async core() {
    return ok(core());
  },
  async mentions({ range, model }) {
    const promptRows = promptVisibilityRows(range, model);
    const { entries, total } = shareOfVoiceEntries(range, model);
    return ok({ snapshot: snapshot(range, model), promptRows, totals: visibilityTotals(range, promptRows), share: { entries, total }, prompts: PROMPTS, wonLost: sampleWonLost(model) });
  },
  async answers({ model, limit }) {
    const rows = model === "all" ? ANSWERS : ANSWERS.filter((a) => a.model === model);
    return ok({ answers: rows.slice(0, Math.max(0, limit)) });
  },
  async sources({ range }) {
    return ok({
      domains: CITATION_DOMAINS,
      urls: CITATION_URLS,
      categories: CITATION_CATEGORIES,
      pageTypes: CITATION_PAGE_TYPES,
      whatsChanged: CITATION_WHATS_CHANGED,
      contentGaps: CITATION_CONTENT_GAPS,
      subreddits: CITATION_SUBREDDITS,
      googleShopping: CITATION_GOOGLE_SHOPPING,
      opportunities: OPPORTUNITIES,
      trend: citationTrend(range),
      categoryTrend: citationCategoryTrend(range),
      pageTypeTrend: citationPageTypeTrend(range),
    });
  },
  async searches() {
    return ok({ stats: FANOUT_STATS, prompts: FANOUT, topQueries: FANOUT_TOP_QUERIES, terms: FANOUT_TERMS, wordChanges: FANOUT_WORD_CHANGES });
  },
  async seo() {
    return ok({ summary: SEO_SUMMARY, traffic: SEO_TRAFFIC_SERIES, keywords: SEO_KEYWORDS, pages: SEO_PAGES, technical: SEO_TECHNICAL, backlinks: SEO_BACKLINKS, devices: SEO_DEVICES, countries: SEO_COUNTRIES, crossChannel: CROSS_CHANNEL });
  },
  async settings() {
    return ok({ ...core(), prompts: PROMPTS, tags: TAGS });
  },
  async aiAccess() {
    return ok(SAMPLE_AI_ACCESS);
  },
  async promptResearch() {
    return ok(SAMPLE_PROMPT_RESEARCH);
  },
  async pageWatches() {
    return ok(SAMPLE_PAGE_WATCHES);
  },
  async competitorChanges() {
    return ok(SAMPLE_COMPETITOR_CHANGES);
  },
  async monitorAlerts() {
    const s = sampleMonitorAlerts();
    return s.status === "ok" ? { ...s, data: { ...s.data, today: SAMPLE_MONITOR_AS_OF } } : s;
  },
  /** No sample Listener posts: the board shows them in live mode only, and nothing is invented. */
  async listenerMentions() {
    return { status: "empty", mode: "sample", reason: "no_data" };
  },
};
