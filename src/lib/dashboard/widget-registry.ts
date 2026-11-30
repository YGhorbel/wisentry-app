/** Central typed My Board widget registry — metadata + grid constraints. */

export const WIDGET_CATEGORIES = [
  "overview",
  "mentions",
  "answers",
  "sources",
  "searches",
  "seo",
] as const;

export type WidgetCategory = (typeof WIDGET_CATEGORIES)[number];

export const CATEGORY_LABELS: Record<WidgetCategory, string> = {
  overview: "Overview",
  mentions: "Mentions",
  answers: "Answers",
  sources: "Sources",
  searches: "Searches",
  seo: "SEO",
};

/**
 * Question groups (H26, #158 D8.3, #159 labels; founder 2026-11-18: 7 groups). Separate from the page categories above: categories drive
 * the dashboard pages, groups drive the library and every choice list, so each choice stays at 15 options or fewer.
 * `agents/src/registry/widgets-data.ts` mirrors these ids; `tests/widget-registry-mirror.test.ts` fails on drift.
 */
export const WIDGET_GROUPS = [
  { id: "showing-up", label: "Am I showing up?", question: "Am I showing up in AI answers?" },
  { id: "ai-answers", label: "What do AI answers say?", question: "How do AI answers talk about me?" },
  { id: "cited", label: "Who gets cited?", question: "Which sources do AI answers cite?" },
  { id: "engines", label: "What are engines searching?", question: "What do AI engines search for?" },
  { id: "google", label: "Google search", question: "How am I doing on Google?" },
  { id: "changed", label: "What changed", question: "What changed this week?" },
  { id: "customers", label: "Who are my customers?", question: "Who are my customers?" },
] as const;

export type WidgetGroupId = (typeof WIDGET_GROUPS)[number]["id"];

export type GridSize = { w: number; h: number };

export type WidgetDefinition = {
  id: string;
  title: string;
  description: string;
  category: WidgetCategory;
  group: WidgetGroupId;
  defaultSize: GridSize;
  minSize: GridSize;
  maxSize: GridSize;
  supportedSizes: ("sm" | "md" | "lg" | "xl")[];
  configurable: boolean;
  dataRequirements: string[];
  availableFilters: ("model" | "range" | "metric")[];
  allowMultiple: boolean;
  preview: "kpi" | "chart" | "list" | "table" | "mix";
};

type SizePick = Pick<WidgetDefinition, "defaultSize" | "minSize" | "maxSize" | "supportedSizes" | "preview">;

function sizes(
  min: GridSize,
  def: GridSize,
  max: GridSize,
  preview: WidgetDefinition["preview"],
  supportedSizes: WidgetDefinition["supportedSizes"] = ["sm", "md", "lg", "xl"],
): SizePick {
  return { minSize: min, defaultSize: def, maxSize: max, supportedSizes, preview };
}

function def(
  partial: Omit<
    WidgetDefinition,
    "allowMultiple" | "configurable" | "supportedSizes" | "defaultSize" | "minSize" | "maxSize" | "preview"
  > &
    Partial<Pick<WidgetDefinition, "allowMultiple" | "configurable">> &
    SizePick,
): WidgetDefinition {
  return {
    allowMultiple: false,
    configurable: false,
    ...partial,
  };
}

/** Per-widget min/default/max from content-based usable dimensions (12-col units). */
export const WIDGET_REGISTRY = {
  kpis: def({
    id: "kpis",
    title: "KPI cards",
    description: "Visibility, SoV, sentiment, position, citations, and organic KPIs.",
    category: "overview",
    group: "showing-up",
    dataRequirements: ["snapshot", "seo-summary", "citations"],
    availableFilters: ["model", "range"],
    ...sizes({ w: 6, h: 3 }, { w: 12, h: 5 }, { w: 12, h: 6 }, "kpi", ["md", "lg", "xl"]),
  }),
  cross: def({
    id: "cross",
    title: "SEO vs GEO opportunities",
    description: "Cross-channel gaps between SERP and AI answers.",
    category: "overview",
    group: "changed",
    dataRequirements: ["cross-channel"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 8, h: 6 }, "list"),
  }),
  emerging: def({
    id: "emerging",
    title: "Emerging search insights",
    description: "New queries, domains, and competitor moves.",
    category: "overview",
    group: "changed",
    dataRequirements: ["sample-copy"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 5 }, "list"),
  }),
  "competitor-changes": def({
    id: "competitor-changes",
    title: "Competitor changes",
    description: "Latest changes on the competitor pages you watch.",
    category: "overview",
    group: "changed",
    dataRequirements: ["monitor-alerts", "page-watches"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
  "won-lost": def({
    id: "won-lost",
    title: "Won and lost questions",
    description: "Per tracked question: AI named you, or a competitor instead, and what changed since the last run.",
    category: "overview",
    group: "changed",
    dataRequirements: ["won-lost"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 8, h: 6 }, "list"),
  }),
  "persona-cards": def({
    id: "persona-cards",
    title: "Persona cards",
    description: "Illustrative audience personas, with a link to ask about each in Studio.",
    category: "overview",
    group: "customers",
    dataRequirements: ["personas"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 4, h: 5 }, { w: 6, h: 7 }, "list"),
  }),
  landscape: def({
    id: "landscape",
    title: "Competitive landscape",
    description: "Multi-brand trend chart and model grid.",
    category: "mentions",
    group: "showing-up",
    dataRequirements: ["snapshot"],
    availableFilters: ["model", "range", "metric"],
    configurable: true,
    ...sizes({ w: 6, h: 4 }, { w: 12, h: 5 }, { w: 12, h: 8 }, "mix", ["lg", "xl"]),
  }),
  visibility: def({
    id: "visibility",
    title: "Visibility by brand",
    description: "Brand vs competitor visibility rates.",
    category: "mentions",
    group: "showing-up",
    dataRequirements: ["snapshot"],
    availableFilters: ["model", "range"],
    ...sizes({ w: 3, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
  share: def({
    id: "share",
    title: "Share of voice",
    description: "Brand vs competitor mention share this period.",
    category: "mentions",
    group: "showing-up",
    dataRequirements: ["snapshot"],
    availableFilters: ["model", "range"],
    ...sizes({ w: 4, h: 4 }, { w: 6, h: 5 }, { w: 12, h: 6 }, "chart", ["md", "lg", "xl"]),
  }),
  "prompt-visibility": def({
    id: "prompt-visibility",
    title: "Prompt visibility",
    description: "Per-prompt visibility with sparkline trends.",
    category: "mentions",
    group: "showing-up",
    dataRequirements: ["prompts", "snapshot"],
    availableFilters: ["model"],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "table", ["md", "lg", "xl"]),
  }),
  "sov-leaderboard": def({
    id: "sov-leaderboard",
    title: "SoV leaderboard",
    description: "Ranked share-of-voice table across brands.",
    category: "mentions",
    group: "showing-up",
    dataRequirements: ["snapshot"],
    availableFilters: ["model", "range"],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "table", ["md", "lg", "xl"]),
  }),
  sentiment: def({
    id: "sentiment",
    title: "Sentiment",
    description: "Score and distribution for brand mentions.",
    category: "answers",
    group: "ai-answers",
    dataRequirements: ["snapshot", "sentiment-counts"],
    availableFilters: ["model", "range"],
    ...sizes({ w: 4, h: 4 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "chart", ["md", "lg", "xl"]),
  }),
  "sentiment-by-model": def({
    id: "sentiment-by-model",
    title: "Sentiment by model",
    description: "Model grid for sentiment scores.",
    category: "answers",
    group: "ai-answers",
    dataRequirements: ["snapshot"],
    availableFilters: ["range"],
    ...sizes({ w: 6, h: 4 }, { w: 8, h: 5 }, { w: 12, h: 7 }, "table", ["md", "lg", "xl"]),
  }),
  responses: def({
    id: "responses",
    title: "Responses",
    description: "Sample AI answers with sentiment and citations.",
    category: "answers",
    group: "ai-answers",
    dataRequirements: ["answers"],
    availableFilters: ["model"],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "table", ["md", "lg", "xl"]),
  }),
  "sentiment-quotes": def({
    id: "sentiment-quotes",
    title: "Praise & criticism",
    description: "Sample positive and negative answer excerpts.",
    category: "answers",
    group: "ai-answers",
    dataRequirements: ["answers"],
    availableFilters: ["model"],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 8, h: 6 }, "list"),
  }),
  citations: def({
    id: "citations",
    title: "Citation performance",
    description: "Top cited domains and citation total.",
    category: "sources",
    group: "cited",
    dataRequirements: ["citation-domains"],
    availableFilters: [],
    ...sizes({ w: 3, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
  "citation-categories": def({
    id: "citation-categories",
    title: "Citation categories",
    description: "Stacked share of citations by source category.",
    category: "sources",
    group: "cited",
    dataRequirements: ["citation-category-trend"],
    availableFilters: ["range"],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "chart", ["md", "lg", "xl"]),
  }),
  "citation-page-types": def({
    id: "citation-page-types",
    title: "Citation page types",
    description: "Stacked share of citations by page type.",
    category: "sources",
    group: "cited",
    dataRequirements: ["citation-page-type-trend"],
    availableFilters: ["range"],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "chart", ["md", "lg", "xl"]),
  }),
  "citation-urls": def({
    id: "citation-urls",
    title: "Top citation URLs",
    description: "Highest-cited pages across the sample set.",
    category: "sources",
    group: "cited",
    dataRequirements: ["citation-urls"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "table", ["md", "lg", "xl"]),
  }),
  "citation-changes": def({
    id: "citation-changes",
    title: "Citation changes",
    description: "New and dropped pages and domains.",
    category: "sources",
    group: "cited",
    dataRequirements: ["citation-whats-changed"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 8, h: 6 }, "list"),
  }),
  "content-gaps": def({
    id: "content-gaps",
    title: "Content gaps",
    description: "Topics where competitors are cited and you are not.",
    category: "sources",
    group: "cited",
    dataRequirements: ["citation-content-gaps"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
  opportunities: def({
    id: "opportunities",
    title: "Citation opportunities",
    description: "What to create or pitch so more answers cite you.",
    category: "sources",
    group: "cited",
    dataRequirements: ["opportunities"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
  "citation-reddit": def({
    id: "citation-reddit",
    title: "Reddit citations",
    description: "Subreddits driving AI answer citations.",
    category: "sources",
    group: "cited",
    dataRequirements: ["citation-subreddits"],
    availableFilters: [],
    ...sizes({ w: 3, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
  fanout: def({
    id: "fanout",
    title: "Query fan-out",
    description: "How often engines expand prompts into web searches.",
    category: "searches",
    group: "engines",
    dataRequirements: ["fanout-stats"],
    availableFilters: [],
    ...sizes({ w: 4, h: 4 }, { w: 4, h: 4 }, { w: 8, h: 6 }, "list"),
  }),
  "fanout-prompts": def({
    id: "fanout-prompts",
    title: "Fan-out by prompt",
    description: "Prompt-level fan-out rates and query counts.",
    category: "searches",
    group: "engines",
    dataRequirements: ["fanout"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "table", ["md", "lg", "xl"]),
  }),
  "top-queries": def({
    id: "top-queries",
    title: "Top web queries",
    description: "Most frequent fan-out search queries.",
    category: "searches",
    group: "engines",
    dataRequirements: ["fanout-top-queries"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "table", ["md", "lg", "xl"]),
  }),
  "query-words": def({
    id: "query-words",
    title: "Query words",
    description: "Rising and falling terms in fan-out searches.",
    category: "searches",
    group: "engines",
    dataRequirements: ["fanout-word-changes"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 8, h: 6 }, "list"),
  }),
  seo: def({
    id: "seo",
    title: "SEO performance",
    description: "Organic clicks and impressions trend.",
    category: "seo",
    group: "google",
    dataRequirements: ["seo-traffic"],
    availableFilters: ["range"],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "chart", ["md", "lg", "xl"]),
  }),
  "seo-devices": def({
    id: "seo-devices",
    title: "SEO by device",
    description: "Organic clicks split by device.",
    category: "seo",
    group: "google",
    dataRequirements: ["seo-devices"],
    availableFilters: [],
    ...sizes({ w: 3, h: 3 }, { w: 4, h: 4 }, { w: 8, h: 5 }, "chart", ["md", "lg"]),
  }),
  "seo-countries": def({
    id: "seo-countries",
    title: "SEO by country",
    description: "Top countries by organic clicks.",
    category: "seo",
    group: "google",
    dataRequirements: ["seo-countries"],
    availableFilters: [],
    ...sizes({ w: 3, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
  keywords: def({
    id: "keywords",
    title: "SEO keywords",
    description: "Tracked keyword positions and volume.",
    category: "seo",
    group: "google",
    dataRequirements: ["seo-keywords"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "table", ["md", "lg", "xl"]),
  }),
  pages: def({
    id: "pages",
    title: "SEO pages",
    description: "Top landing pages by clicks.",
    category: "seo",
    group: "google",
    dataRequirements: ["seo-pages"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 6, h: 4 }, { w: 12, h: 6 }, "table", ["md", "lg", "xl"]),
  }),
  technical: def({
    id: "technical",
    title: "Technical SEO",
    description: "Sample crawl / CWV issues.",
    category: "seo",
    group: "google",
    dataRequirements: ["seo-technical"],
    availableFilters: [],
    ...sizes({ w: 4, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
  backlinks: def({
    id: "backlinks",
    title: "Backlinks",
    description: "Referring domains in the sample set.",
    category: "seo",
    group: "google",
    dataRequirements: ["seo-backlinks"],
    availableFilters: [],
    ...sizes({ w: 3, h: 3 }, { w: 4, h: 4 }, { w: 6, h: 6 }, "list"),
  }),
} as const satisfies Record<string, WidgetDefinition>;

export type WidgetId = keyof typeof WIDGET_REGISTRY;

export const WIDGET_IDS = Object.keys(WIDGET_REGISTRY) as WidgetId[];

export const DEFAULT_WIDGET_IDS: WidgetId[] = [
  "kpis",
  "landscape",
  "citations",
  "seo",
  "share",
  "sentiment",
  "cross",
];

export function isWidgetId(value: unknown): value is WidgetId {
  return typeof value === "string" && value in WIDGET_REGISTRY;
}

export function getWidget(id: WidgetId): WidgetDefinition {
  return WIDGET_REGISTRY[id];
}

export function listWidgets(category?: WidgetCategory): WidgetDefinition[] {
  const all = WIDGET_IDS.map((id) => WIDGET_REGISTRY[id]);
  if (!category) return all;
  return all.filter((w) => w.category === category);
}

export function widgetsInGroup(group: WidgetGroupId): WidgetDefinition[] {
  return WIDGET_IDS.map((id) => WIDGET_REGISTRY[id]).filter((w) => w.group === group);
}

export function footprintLabel(def: WidgetDefinition): string {
  const { defaultSize: d, minSize: min, maxSize: max } = def;
  return `${d.w}×${d.h} · min ${min.w}×${min.h} · max ${max.w}×${max.h}`;
}
