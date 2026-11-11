/**
 * The dashboard data contract. Views read these shapes; a source (sample today, live later) fills them.
 * Types only: this file must stay safe to import from client components, so it imports no server code.
 */
import type { BRAND, ModelFilter, ModelId, PromptRow, RangeDays, Snapshot } from "../data";
import type { Answer, citationCategoryTrend, citationPageTypeTrend, citationTrend, CITATION_CATEGORIES, CITATION_CONTENT_GAPS, CITATION_DOMAINS, CITATION_GOOGLE_SHOPPING, CITATION_PAGE_TYPES, CITATION_SUBREDDITS, CITATION_URLS, CITATION_WHATS_CHANGED, FANOUT, FANOUT_STATS, FANOUT_TERMS, FANOUT_TOP_QUERIES, FANOUT_WORD_CHANGES, OPPORTUNITIES } from "../content";
import type { CROSS_CHANNEL, SEO_BACKLINKS, SEO_COUNTRIES, SEO_DEVICES, SEO_KEYWORDS, SEO_PAGES, SEO_SUMMARY, SEO_TECHNICAL, SEO_TRAFFIC_SERIES } from "../seo-data";
import type { PromptVisibilityRow, VisibilityTotals } from "../visibility";
import type { ShareEntry } from "../share-of-voice";

export type SourceMode = "sample" | "live";
export type DashboardQuery = { projectId: string; range: RangeDays; model: ModelFilter };

/** One result type for every section: data, nothing yet, or an error. Never sample numbers dressed as live ones. */
export type Sourced<T> =
  | { status: "ok"; mode: SourceMode; isSample: boolean; asOf: string; data: T }
  | { status: "empty"; mode: SourceMode; reason: "no_brand" | "no_runs" }
  | { status: "error"; mode: SourceMode; code: "unavailable" | "rate_limited" | "bad_data" };

export type CoreView = {
  brand: typeof BRAND;
  models: { id: ModelId; label: string }[];
  competitors: { name: string; domain: string }[];
};

export type MentionsView = {
  snapshot: Snapshot;
  promptRows: PromptVisibilityRow[];
  totals: VisibilityTotals;
  share: { entries: ShareEntry[]; total: number };
  prompts: PromptRow[];
};

export type AnswersView = { answers: Answer[] };

export type SourcesView = {
  domains: typeof CITATION_DOMAINS;
  urls: typeof CITATION_URLS;
  categories: typeof CITATION_CATEGORIES;
  pageTypes: typeof CITATION_PAGE_TYPES;
  whatsChanged: typeof CITATION_WHATS_CHANGED;
  contentGaps: typeof CITATION_CONTENT_GAPS;
  subreddits: typeof CITATION_SUBREDDITS;
  googleShopping: typeof CITATION_GOOGLE_SHOPPING;
  opportunities: typeof OPPORTUNITIES;
  trend: ReturnType<typeof citationTrend>;
  categoryTrend: ReturnType<typeof citationCategoryTrend>;
  pageTypeTrend: ReturnType<typeof citationPageTypeTrend>;
};

export type SearchesView = {
  stats: typeof FANOUT_STATS;
  prompts: typeof FANOUT;
  topQueries: typeof FANOUT_TOP_QUERIES;
  terms: typeof FANOUT_TERMS;
  wordChanges: typeof FANOUT_WORD_CHANGES;
};

export type SeoView = {
  summary: typeof SEO_SUMMARY;
  traffic: typeof SEO_TRAFFIC_SERIES;
  keywords: typeof SEO_KEYWORDS;
  pages: typeof SEO_PAGES;
  technical: typeof SEO_TECHNICAL;
  backlinks: typeof SEO_BACKLINKS;
  devices: typeof SEO_DEVICES;
  countries: typeof SEO_COUNTRIES;
  crossChannel: typeof CROSS_CHANNEL;
};

export type SettingsView = CoreView & { prompts: PromptRow[]; tags: string[] };

export interface DashboardSource {
  core(projectId: string): Promise<Sourced<CoreView>>;
  mentions(q: DashboardQuery): Promise<Sourced<MentionsView>>;
  answers(q: DashboardQuery & { limit: number }): Promise<Sourced<AnswersView>>;
  sources(q: DashboardQuery): Promise<Sourced<SourcesView>>;
  searches(q: DashboardQuery): Promise<Sourced<SearchesView>>;
  seo(q: DashboardQuery): Promise<Sourced<SeoView>>;
  settings(projectId: string): Promise<Sourced<SettingsView>>;
}

