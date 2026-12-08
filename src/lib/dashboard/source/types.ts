/**
 * The dashboard data contract. Views read these shapes; a source (sample today, live later) fills them.
 * Types only: this file must stay safe to import from client components, so it imports no server code.
 */
import type { BRAND, ModelFilter, ModelId, PromptRow, RangeDays, Snapshot } from "../data";
import type { Answer, CitationCategoryKey, CitationPageTypeKey, CITATION_GOOGLE_SHOPPING, CITATION_SUBREDDITS, OPPORTUNITIES } from "../content";
import type { CROSS_CHANNEL, SEO_BACKLINKS, SEO_COUNTRIES, SEO_DEVICES, SEO_KEYWORDS, SEO_PAGES, SEO_SUMMARY, SEO_TECHNICAL, SEO_TRAFFIC_SERIES } from "../seo-data";
import type { PromptVisibilityRow, VisibilityTotals } from "../visibility";
import type { ShareEntry } from "../share-of-voice";
import type { MonitorAlertList } from "../monitor";
import type { AiAccessView, CompetitorChangesView, PageWatchView, PromptResearchView } from "./gtm-types";
import type { WonLostView } from "../won-lost";

export type * from "./gtm-types";

export type SourceMode = "sample" | "live";
export type DashboardQuery = { projectId: string; range: RangeDays; model: ModelFilter };

/** One result type for every section: data, nothing yet, or an error. Never sample numbers dressed as live ones. */
export type Sourced<T> =
  | { status: "ok"; mode: SourceMode; isSample: boolean; asOf: string; data: T }
  | { status: "empty"; mode: SourceMode; reason: "no_brand" | "no_runs" | "no_data" }
  | { status: "error"; mode: SourceMode; code: "unavailable" | "rate_limited" | "bad_data" };

export type CoreView = {
  brand: typeof BRAND;
  models: { id: ModelId; label: string }[];
  competitors: { name: string; domain: string; /** Set by the live source: the entity id the page-watch writes need. */ id?: string }[];
};

export type MentionsView = {
  snapshot: Snapshot;
  promptRows: PromptVisibilityRow[];
  totals: VisibilityTotals;
  share: { entries: ShareEntry[]; total: number };
  prompts: PromptRow[];
  /** Won and lost per tracked question (#177). Absent when the live read failed; the rest of the view still shows. */
  wonLost?: WonLostView;
};

export type AnswersView = { answers: Answer[] };

/** Citation and fan-out shapes. Explicit (not `typeof` the sample data) so live data of any content fits; the sample data satisfies them. */
export type CitationDomainRow = { domain: string; count: number; category: CitationCategoryKey; share: number; changePercent: number | null; exampleTitle: string };
export type CitationUrlRow = { title: string; url: string; domain: string; count: number; category: CitationCategoryKey; pageType: CitationPageTypeKey; avgPosition: number; promptCount: number; isNew: boolean };
export type CitationCategoryRow = { key: CitationCategoryKey; label: string; share: number };
export type CitationPageTypeRow = { key: CitationPageTypeKey; label: string; count: number };
export type CitationChangesView = {
  newUrls: { url: string; domain: string; count: number; promptCount: number; category: CitationCategoryKey }[];
  droppedUrls: { url: string; domain: string; previousCount: number; currentCount: number; category: CitationCategoryKey }[];
  newDomains: { domain: string; count: number; category: CitationCategoryKey }[];
  droppedDomains: { domain: string; previousCount: number; category: CitationCategoryKey }[];
};
export type ContentGapRow = { id: string; value: string; competitorCitationCount: number; uniqueCompetitors: number };
export type CitationTrendPoint = { date: string; brand: number; other: number };
export type CitationCategoryTrendPoint = { date: string } & Record<CitationCategoryKey, number>;
export type CitationPageTypeTrendPoint = { date: string } & Partial<Record<CitationPageTypeKey, number>>;

export type SourcesView = {
  domains: CitationDomainRow[];
  urls: CitationUrlRow[];
  categories: CitationCategoryRow[];
  pageTypes: CitationPageTypeRow[];
  whatsChanged: CitationChangesView;
  contentGaps: ContentGapRow[];
  subreddits: typeof CITATION_SUBREDDITS;
  googleShopping: typeof CITATION_GOOGLE_SHOPPING;
  opportunities: typeof OPPORTUNITIES;
  trend: CitationTrendPoint[];
  categoryTrend: CitationCategoryTrendPoint[];
  pageTypeTrend: CitationPageTypeTrendPoint[];
};

export type FanoutPromptView = { id: string; text: string; queries: number; avg: number; fanoutRuns: number; variations: { query: string; count: number }[] };
export type FanoutTopQueryView = { query: string; prompts: number; runs: number; promptRefs: { promptId: string; promptValue: string; runs: number }[] };
export type FanoutWordView = { word: string; count: number; sharePct: number; isStop: boolean };

export type SearchesView = {
  stats: { totalRuns: number; fanoutRuns: number; avgQueriesPerFanoutRun: number; byModel: { model: string; fanoutRuns: number; unknown: number }[] };
  prompts: FanoutPromptView[];
  topQueries: FanoutTopQueryView[];
  terms: { term: string; count: number }[];
  wordChanges: { added: FanoutWordView[]; preserved: FanoutWordView[]; dropped: FanoutWordView[] };
};

export type SeoView = {
  summary: typeof SEO_SUMMARY;
  traffic: typeof SEO_TRAFFIC_SERIES;
  keywords: typeof SEO_KEYWORDS;
  pages: typeof SEO_PAGES;
  technical: (typeof SEO_TECHNICAL[number] & { label?: string; help?: string })[];
  backlinks: typeof SEO_BACKLINKS;
  devices: typeof SEO_DEVICES;
  countries: typeof SEO_COUNTRIES;
  crossChannel: typeof CROSS_CHANNEL;
  /** Live only: which real sources fed the view and what they cover. Absent in sample mode. Fields without a source (traffic series, backlinks, devices, countries, cross-channel, volume, intent, changes) are empty or 0, never invented. */
  coverage?: {
    gsc: { siteUrl: string; startDate: string; endDate: string; windowDays: number; pulledAt: string } | null;
    crawl: { origin: string; finishedAt: string; pages: number; capped: boolean } | null;
  };
};

/** `crawlPageCap` (Q5): the project's crawl page cap setting, live only; null means none. */
export type SettingsView = CoreView & { prompts: PromptRow[]; tags: string[]; crawlPageCap?: number | null };

/** Monitor alerts (step J) for the board's weekly digest. `today` ends the 7-day window. */
export type MonitorAlertsView = MonitorAlertList & { today: string };

/** One Listener post (A6): what the post row holds, never post text, an author or the classifier's reason. `url` is http(s) only. */
export type ListenerMention = {
  id: string;
  /** The adapter, for example `linkup:forum`, `linkup:review`, `linkup:news`. */
  source: string;
  kind: "pain" | "hiring" | "funding" | "mention";
  title: string;
  url: string;
  community?: string;
  postedAt?: string;
  firstSeenAt: string;
  label?: "request" | "complaint" | "switching" | "question" | "other";
  intentStrength?: "high" | "medium" | "low" | "none";
};
export type ListenerMentionsView = { mentions: ListenerMention[] };

/** What "My board" reads in live mode (A2b): the five sections its widgets draw on, plus the monitor alerts and the Listener posts (A6), each with its own status. */
export type BoardData = {
  mentions: Sourced<MentionsView>;
  answers: Sourced<AnswersView>;
  sources: Sourced<SourcesView>;
  searches: Sourced<SearchesView>;
  seo: Sourced<SeoView>;
  alerts: Sourced<MonitorAlertsView>;
  listener: Sourced<ListenerMentionsView>;
};

export interface DashboardSource {
  core(projectId: string): Promise<Sourced<CoreView>>;
  mentions(q: DashboardQuery): Promise<Sourced<MentionsView>>;
  answers(q: DashboardQuery & { limit: number }): Promise<Sourced<AnswersView>>;
  sources(q: DashboardQuery): Promise<Sourced<SourcesView>>;
  searches(q: DashboardQuery): Promise<Sourced<SearchesView>>;
  seo(q: DashboardQuery): Promise<Sourced<SeoView>>;
  settings(projectId: string): Promise<Sourced<SettingsView>>;
  /** GTM features (DC1). */
  aiAccess(q: DashboardQuery): Promise<Sourced<AiAccessView>>;
  promptResearch(q: DashboardQuery): Promise<Sourced<PromptResearchView>>;
  pageWatches(q: DashboardQuery): Promise<Sourced<PageWatchView>>;
  /** Recent competitor page changes, each with one drafted reply (#177). */
  competitorChanges(q: DashboardQuery): Promise<Sourced<CompetitorChangesView>>;
  /** Monitor alerts and the Listener's newest posts (A6). */
  monitorAlerts(q: DashboardQuery): Promise<Sourced<MonitorAlertsView>>;
  listenerMentions(q: DashboardQuery): Promise<Sourced<ListenerMentionsView>>;
}

