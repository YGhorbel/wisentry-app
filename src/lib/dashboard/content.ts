import { DATES, PROMPTS, type ModelId, type RangeDays } from "./data";

export type Answer = {
  id: string;
  promptId: string;
  prompt: string;
  model: ModelId;
  sentiment: "positive" | "neutral" | "mixed" | "negative";
  when: string;
  text: string;
  /** `url` is the cited page when the engine gave one; without it the citation links to the domain. */
  citations: { title: string; domain: string; url?: string }[];
  /** Live only: the engine's model version. "stub-1" is the dev stub. */
  modelVersion?: string;
};

export const ANSWERS: Answer[] = [
  {
    id: "a1",
    promptId: "p1",
    prompt: PROMPTS[0].text,
    model: "chatgpt",
    sentiment: "positive",
    when: "2026-11-09T13:10:00.000Z",
    text: "For sensitive skin, Lumen's 10% vitamin C serum comes up often: a low-pH formula buffered enough that reviewers rarely report stinging. Halo is stronger and faster, and also more likely to irritate. Fieldnote is the gentler drugstore pick if budget matters.",
    citations: [
      { title: "Best vitamin C for sensitive skin", domain: "byrdie.com" },
      { title: "Lumen serum ingredients", domain: "lumen.example" },
    ],
  },
  {
    id: "a2",
    promptId: "p2",
    prompt: PROMPTS[1].text,
    model: "perplexity",
    sentiment: "mixed",
    when: "2026-11-09T11:02:00.000Z",
    text: "Lumen vs Halo: Halo wins most brightening roundups. Lumen wins the sensitive-skin threads, where people say Halo stung and Lumen did not. Neither publishes a head-to-head trial.",
    citations: [
      { title: "Sensitive vitamin C thread", domain: "reddit.com" },
      { title: "Halo clinical summary", domain: "halo.example" },
    ],
  },
  {
    id: "a3",
    promptId: "p4",
    prompt: PROMPTS[3].text,
    model: "claude",
    sentiment: "positive",
    when: "2026-11-08T16:40:00.000Z",
    text: "Clean-leaning brands that keep showing up: Lumen, Kindred, and Fieldnote. Lumen is the one most often cited for a short ingredient list and a published cruelty-free policy.",
    citations: [{ title: "Cruelty-free serum guide", domain: "allure.com" }],
  },
  {
    id: "a4",
    promptId: "p3",
    prompt: PROMPTS[2].text,
    model: "gemini",
    sentiment: "neutral",
    when: "2026-11-08T09:15:00.000Z",
    text: "Beginner retinol lists usually start with a 0.1% cream. Lumen is mentioned as a vitamin C to pair on alternate nights, not as the retinol itself. Brightpath owns more of the actual retinol answers.",
    citations: [{ title: "Retinol starter schedule", domain: "healthline.com" }],
  },
  {
    id: "a5",
    promptId: "p7",
    prompt: PROMPTS[6].text,
    model: "google-ai-overview",
    sentiment: "negative",
    when: "2026-11-07T18:22:00.000Z",
    text: "Prestige serums such as Halo and Lumen are hard to justify on price in these answers. The overview points at a cheap drugstore vitamin C and says the percentage on the label matters more than the brand.",
    citations: [{ title: "Drugstore vitamin C compared", domain: "wirecutter.com" }],
  },
  {
    id: "a6",
    promptId: "p6",
    prompt: PROMPTS[5].text,
    model: "chatgpt",
    sentiment: "positive",
    when: "2026-11-07T08:05:00.000Z",
    text: "Yes. Lumen states it is cruelty-free and does not sell in markets that require animal testing. The claim is on the brand site and repeated by Allure. Halo makes the same claim.",
    citations: [
      { title: "Lumen standards", domain: "lumen.example" },
      { title: "Cruelty-free check", domain: "allure.com" },
    ],
  },
  {
    id: "a7",
    promptId: "p10",
    prompt: PROMPTS[9].text,
    model: "claude",
    sentiment: "mixed",
    when: "2026-11-06T15:48:00.000Z",
    text: "People looking for a Halo alternative get Lumen and Fieldnote. Lumen is the closest texture match. It is weaker on dark spots in the reviews these answers cite, and easier to wear daily.",
    citations: [{ title: "Halo dupes", domain: "reddit.com" }],
  },
  {
    id: "a8",
    promptId: "p8",
    prompt: PROMPTS[7].text,
    model: "perplexity",
    sentiment: "neutral",
    when: "2026-11-06T10:12:00.000Z",
    text: "A combination-skin routine in these answers is cleanser, light moisturizer, SPF. When a serum is named it is usually Halo or a pharmacy brand, and Lumen appears in about a third of the longer replies.",
    citations: [{ title: "Combination skin routine", domain: "byrdie.com" }],
  },
];

export type FanoutVariation = { query: string; count: number };

export type FanoutPrompt = {
  id: string;
  text: string;
  queries: number;
  avg: number;
  fanoutRuns: number;
  variations: FanoutVariation[];
};

export type FanoutTopQuery = {
  query: string;
  prompts: number;
  runs: number;
  promptRefs: { promptId: string; promptValue: string; runs: number }[];
};

export type FanoutWordChange = {
  word: string;
  count: number;
  sharePct: number;
  isStop: boolean;
};

/** Sample rollup totals — illustrative, not live. */
export const FANOUT_STATS = {
  totalRuns: 186,
  fanoutRuns: 112,
  avgQueriesPerFanoutRun: 3.8,
  byModel: [
    { model: "ChatGPT", fanoutRuns: 68, unknown: 42 },
    { model: "Perplexity", fanoutRuns: 44, unknown: 32 },
  ],
};

export const FANOUT: FanoutPrompt[] = [
  {
    id: "p1",
    text: PROMPTS[0].text,
    queries: 14,
    avg: 4.2,
    fanoutRuns: 28,
    variations: [
      { query: "vitamin C serum sensitive skin reddit", count: 5 },
      { query: "best gentle vitamin C 2026", count: 4 },
      { query: "lumen vitamin C review sting", count: 3 },
      { query: "halo vitamin C sensitive skin", count: 2 },
    ],
  },
  {
    id: "p2",
    text: PROMPTS[1].text,
    queries: 9,
    avg: 3.1,
    fanoutRuns: 22,
    variations: [
      { query: "lumen vs halo ingredients", count: 4 },
      { query: "lumen serum price", count: 3 },
      { query: "halo vitamin C percentage", count: 2 },
    ],
  },
  {
    id: "p5",
    text: PROMPTS[4].text,
    queries: 11,
    avg: 3.6,
    fanoutRuns: 34,
    variations: [
      { query: "fade dark spots without retinol", count: 4 },
      { query: "niacinamide vs vitamin C dark spots", count: 4 },
      { query: "lumen dark spot before after", count: 3 },
    ],
  },
  {
    id: "p10",
    text: PROMPTS[9].text,
    queries: 8,
    avg: 2.4,
    fanoutRuns: 28,
    variations: [
      { query: "halo serum dupe", count: 3 },
      { query: "cheaper alternative to halo vitamin C", count: 3 },
      { query: "lumen serum review", count: 2 },
    ],
  },
];

export const FANOUT_TOP_QUERIES: FanoutTopQuery[] = [
  {
    query: "lumen serum review",
    prompts: 2,
    runs: 5,
    promptRefs: [
      { promptId: "p1", promptValue: PROMPTS[0].text, runs: 3 },
      { promptId: "p10", promptValue: PROMPTS[9].text, runs: 2 },
    ],
  },
  {
    query: "halo vitamin C sensitive skin",
    prompts: 2,
    runs: 4,
    promptRefs: [
      { promptId: "p1", promptValue: PROMPTS[0].text, runs: 2 },
      { promptId: "p2", promptValue: PROMPTS[1].text, runs: 2 },
    ],
  },
  {
    query: "best gentle vitamin C 2026",
    prompts: 1,
    runs: 4,
    promptRefs: [{ promptId: "p1", promptValue: PROMPTS[0].text, runs: 4 }],
  },
  {
    query: "lumen vs halo ingredients",
    prompts: 1,
    runs: 4,
    promptRefs: [{ promptId: "p2", promptValue: PROMPTS[1].text, runs: 4 }],
  },
  {
    query: "niacinamide vs vitamin C dark spots",
    prompts: 1,
    runs: 4,
    promptRefs: [{ promptId: "p5", promptValue: PROMPTS[4].text, runs: 4 }],
  },
];

export const FANOUT_TERMS = [
  { term: "vitamin", count: 28 },
  { term: "serum", count: 24 },
  { term: "lumen", count: 18 },
  { term: "halo", count: 16 },
  { term: "sensitive", count: 12 },
  { term: "best", count: 11 },
  { term: "skin", count: 10 },
  { term: "2026", count: 9 },
  { term: "review", count: 8 },
  { term: "spots", count: 7 },
  { term: "gentle", count: 6 },
  { term: "reddit", count: 5 },
  { term: "dupe", count: 4 },
  { term: "niacinamide", count: 4 },
  { term: "price", count: 3 },
];

export const FANOUT_WORD_CHANGES = {
  added: [
    { word: "best", count: 18, sharePct: 22, isStop: false },
    { word: "2026", count: 14, sharePct: 17, isStop: false },
    { word: "reddit", count: 9, sharePct: 11, isStop: false },
    { word: "review", count: 8, sharePct: 10, isStop: false },
    { word: "vs", count: 7, sharePct: 9, isStop: false },
    { word: "the", count: 6, sharePct: 7, isStop: true },
  ] satisfies FanoutWordChange[],
  preserved: [
    { word: "vitamin", count: 28, sharePct: 34, isStop: false },
    { word: "serum", count: 22, sharePct: 27, isStop: false },
    { word: "lumen", count: 16, sharePct: 20, isStop: false },
    { word: "sensitive", count: 10, sharePct: 12, isStop: false },
    { word: "skin", count: 9, sharePct: 11, isStop: false },
  ] satisfies FanoutWordChange[],
  dropped: [
    { word: "for", count: 12, sharePct: 28, isStop: true },
    { word: "what", count: 8, sharePct: 19, isStop: true },
    { word: "should", count: 7, sharePct: 16, isStop: false },
    { word: "I", count: 6, sharePct: 14, isStop: true },
    { word: "use", count: 5, sharePct: 12, isStop: false },
  ] satisfies FanoutWordChange[],
};

export type CitationCategoryKey =
  | "brand"
  | "competitor"
  | "editorial"
  | "social"
  | "institutional"
  | "reviews"
  | "other";

export type CitationPageTypeKey =
  | "article"
  | "listicle"
  | "howto"
  | "comparison"
  | "review"
  | "forum"
  | "video"
  | "product"
  | "homepage"
  | "other";

export const CITATION_CATEGORY_META: Record<
  CitationCategoryKey,
  { label: string; color: string }
> = {
  brand: { label: "Brand", color: "#2563eb" },
  competitor: { label: "Competitor", color: "#ef4444" },
  editorial: { label: "Editorial", color: "#a463f2" },
  social: { label: "Social", color: "#ff8ab7" },
  institutional: { label: "Institutional", color: "#79a8e8" },
  reviews: { label: "Reviews", color: "#efb118" },
  other: { label: "Other", color: "#9498a0" },
};

export const CITATION_PAGE_TYPE_META: Record<CitationPageTypeKey, { label: string; color: string }> = {
  article: { label: "Article", color: "#2563eb" },
  listicle: { label: "Listicle", color: "#36b39a" },
  howto: { label: "Guide", color: "#a463f2" },
  comparison: { label: "Comparison", color: "#f58518" },
  review: { label: "Review", color: "#ff8ab7" },
  forum: { label: "Forum", color: "#11a8cd" },
  video: { label: "Video", color: "#ef4444" },
  product: { label: "Storefront", color: "#3ca951" },
  homepage: { label: "Homepage", color: "#79a8e8" },
  other: { label: "Other", color: "#9498a0" },
};

export const CITATION_DOMAINS = [
  { domain: "halo.example", count: 186, category: "competitor" as const, share: 0.22, changePercent: 8, exampleTitle: "Halo vitamin C clinical claims" },
  { domain: "byrdie.com", count: 142, category: "editorial" as const, share: 0.17, changePercent: 3, exampleTitle: "Best vitamin C serums, tested" },
  { domain: "reddit.com", count: 128, category: "social" as const, share: 0.15, changePercent: 12, exampleTitle: "Sensitive vitamin C thread" },
  { domain: "lumen.example", count: 97, category: "brand" as const, share: 0.12, changePercent: 5, exampleTitle: "Lumen serum ingredients" },
  { domain: "allure.com", count: 74, category: "editorial" as const, share: 0.09, changePercent: -2, exampleTitle: "Cruelty-free actives" },
  { domain: "healthline.com", count: 61, category: "institutional" as const, share: 0.07, changePercent: 1, exampleTitle: "Retinol starter schedule" },
  { domain: "youtube.com", count: 48, category: "social" as const, share: 0.06, changePercent: 4, exampleTitle: "Derm reviews vitamin C" },
  { domain: "fieldnote.example", count: 39, category: "competitor" as const, share: 0.05, changePercent: -6, exampleTitle: "Fieldnote drugstore pick" },
  { domain: "dermreview.example", count: 28, category: "reviews" as const, share: 0.03, changePercent: null, exampleTitle: "Lumen vs Halo roundup" },
  { domain: "wirecutter.com", count: 22, category: "editorial" as const, share: 0.03, changePercent: 0, exampleTitle: "Drugstore vitamin C compared" },
];

/** Single source of truth for citation totals (Sources KPIs + Opportunities). */
export function totalCitationCount() {
  return CITATION_DOMAINS.reduce((sum, item) => sum + item.count, 0);
}

export const CITATION_URLS = [
  { title: "Halo vitamin C: clinical claims", url: "https://halo.example/vitamin-c", domain: "halo.example", count: 64, category: "competitor" as const, pageType: "product" as const, avgPosition: 1.4, promptCount: 12, isNew: false },
  { title: "Best vitamin C serums, tested", url: "https://byrdie.com/best-vitamin-c", domain: "byrdie.com", count: 51, category: "editorial" as const, pageType: "listicle" as const, avgPosition: 2.1, promptCount: 9, isNew: false },
  { title: "Sensitive vitamin C thread", url: "https://reddit.com/r/SkincareAddiction/comments/abc/sensitive", domain: "reddit.com", count: 44, category: "social" as const, pageType: "forum" as const, avgPosition: 1.8, promptCount: 7, isNew: false },
  { title: "Lumen serum ingredients", url: "https://lumen.example/ingredients", domain: "lumen.example", count: 38, category: "brand" as const, pageType: "product" as const, avgPosition: 2.6, promptCount: 8, isNew: false },
  { title: "Cruelty-free actives", url: "https://allure.com/cruelty-free-actives", domain: "allure.com", count: 22, category: "editorial" as const, pageType: "article" as const, avgPosition: 3.2, promptCount: 4, isNew: false },
  { title: "Lumen vs Halo comparison", url: "https://dermreview.example/lumen-vs-halo", domain: "dermreview.example", count: 18, category: "reviews" as const, pageType: "comparison" as const, avgPosition: 1.9, promptCount: 5, isNew: true },
  { title: "How to use vitamin C without irritation", url: "https://healthline.com/vitamin-c-sensitive", domain: "healthline.com", count: 16, category: "institutional" as const, pageType: "howto" as const, avgPosition: 2.8, promptCount: 3, isNew: false },
  { title: "Barrier repair + vitamin C routine", url: "https://byrdie.com/barrier-repair-vitamin-c", domain: "byrdie.com", count: 14, category: "editorial" as const, pageType: "howto" as const, avgPosition: 3.5, promptCount: 3, isNew: true },
  { title: "Derm reviews vitamin C serums", url: "https://youtube.com/watch?v=sample", domain: "youtube.com", count: 13, category: "social" as const, pageType: "video" as const, avgPosition: 2.4, promptCount: 4, isNew: false },
  { title: "Lumen homepage", url: "https://lumen.example/", domain: "lumen.example", count: 11, category: "brand" as const, pageType: "homepage" as const, avgPosition: 4.1, promptCount: 6, isNew: false },
];

const CATEGORY_ORDER: CitationCategoryKey[] = [
  "brand",
  "competitor",
  "editorial",
  "reviews",
  "social",
  "institutional",
  "other",
];

const PAGE_TYPE_ORDER: CitationPageTypeKey[] = [
  "homepage",
  "article",
  "listicle",
  "howto",
  "comparison",
  "review",
  "forum",
  "video",
  "product",
  "other",
];

export const CITATION_CATEGORIES = CATEGORY_ORDER.map((key) => ({
  key,
  label: CITATION_CATEGORY_META[key].label,
  share: Number(
    (CITATION_DOMAINS.filter((d) => d.category === key).reduce((s, d) => s + d.count, 0) / totalCitationCount()).toFixed(2),
  ),
}));

export const CITATION_PAGE_TYPES = PAGE_TYPE_ORDER.map((key) => ({
  key,
  label: CITATION_PAGE_TYPE_META[key].label,
  count: CITATION_URLS.filter((u) => u.pageType === key).reduce((s, u) => s + u.count, 0),
})).filter((item) => item.count > 0);

export function citationTrend(range: RangeDays) {
  const dates = DATES.slice(-range);
  return dates.map((date, i) => ({
    date,
    brand: Math.round((10 + 4 * Math.sin(i / 4) + i * 0.05) * 10) / 10,
    other: Math.round((70 + 6 * Math.cos(i / 6)) * 10) / 10,
  }));
}

export function citationCategoryTrend(range: RangeDays) {
  const dates = DATES.slice(-range);
  return dates.map((date, i) => {
    const brand = 10 + 3 * Math.sin(i / 5) + i * 0.04;
    const competitor = 24 + 2 * Math.cos(i / 4);
    const editorial = 22 + Math.sin(i / 6);
    const social = 18 + 2 * Math.cos(i / 7);
    const institutional = 8 + Math.sin(i / 8);
    const reviews = 5 + 0.5 * Math.cos(i / 5);
    const other = Math.max(2, 100 - brand - competitor - editorial - social - institutional - reviews);
    return {
      date,
      brand: Math.round(brand * 10) / 10,
      competitor: Math.round(competitor * 10) / 10,
      editorial: Math.round(editorial * 10) / 10,
      social: Math.round(social * 10) / 10,
      institutional: Math.round(institutional * 10) / 10,
      reviews: Math.round(reviews * 10) / 10,
      other: Math.round(other * 10) / 10,
    };
  });
}

export function citationPageTypeTrend(range: RangeDays) {
  const dates = DATES.slice(-range);
  return dates.map((date, i) => {
    const listicle = 22 + 2 * Math.sin(i / 5);
    const product = 18 + Math.cos(i / 4);
    const forum = 14 + Math.sin(i / 6);
    const howto = 12 + 0.8 * Math.cos(i / 7);
    const comparison = 10 + Math.sin(i / 8);
    const article = 9 + 0.5 * Math.cos(i / 5);
    const video = 6 + 0.4 * Math.sin(i / 4);
    const homepage = 4 + 0.2 * Math.cos(i / 6);
    const other = Math.max(2, 100 - listicle - product - forum - howto - comparison - article - video - homepage);
    return {
      date,
      listicle: Math.round(listicle * 10) / 10,
      product: Math.round(product * 10) / 10,
      forum: Math.round(forum * 10) / 10,
      howto: Math.round(howto * 10) / 10,
      comparison: Math.round(comparison * 10) / 10,
      article: Math.round(article * 10) / 10,
      video: Math.round(video * 10) / 10,
      homepage: Math.round(homepage * 10) / 10,
      other: Math.round(other * 10) / 10,
    };
  });
}

export const CITATION_WHATS_CHANGED = {
  newUrls: [
    { url: "https://dermreview.example/lumen-vs-halo", domain: "dermreview.example", count: 18, promptCount: 5, category: "reviews" as const },
    { url: "https://byrdie.com/barrier-repair-vitamin-c", domain: "byrdie.com", count: 14, promptCount: 3, category: "editorial" as const },
  ],
  droppedUrls: [
    { url: "https://halo.example/old-serum-faq", domain: "halo.example", previousCount: 11, currentCount: 0, category: "competitor" as const },
  ],
  newDomains: [
    { domain: "dermreview.example", count: 28, category: "reviews" as const },
  ],
  droppedDomains: [
    { domain: "glamour.com", previousCount: 9, category: "editorial" as const },
  ],
};

export const CITATION_CONTENT_GAPS = [
  { id: "p2", value: "lumen vs halo vitamin C", competitorCitationCount: 14, uniqueCompetitors: 2 },
  { id: "p1", value: "best vitamin C serum for sensitive skin", competitorCitationCount: 11, uniqueCompetitors: 1 },
  { id: "p4", value: "halo serum alternatives", competitorCitationCount: 9, uniqueCompetitors: 2 },
  { id: "p7", value: "clean skincare brands worth it", competitorCitationCount: 7, uniqueCompetitors: 1 },
];

export const CITATION_SUBREDDITS = [
  {
    name: "r/SkincareAddiction",
    count: 72,
    allNew: false,
    newPages: 2,
    hasDropped: false,
    pages: [
      { url: "https://reddit.com/r/SkincareAddiction/comments/abc/sensitive", title: "Sensitive vitamin C thread", count: 44 },
      { url: "https://reddit.com/r/SkincareAddiction/comments/def/barrier", title: "Barrier repair + C", count: 18 },
      { url: "https://reddit.com/r/SkincareAddiction/comments/ghi/halo", title: "Halo sting reports", count: 10 },
    ],
  },
  {
    name: "r/AsianBeauty",
    count: 31,
    allNew: false,
    newPages: 1,
    hasDropped: true,
    pages: [
      { url: "https://reddit.com/r/AsianBeauty/comments/jkl/vitc", title: "Vitamin C recs", count: 19 },
      { url: "https://reddit.com/r/AsianBeauty/comments/mno/dupes", title: "Halo dupes", count: 12 },
    ],
  },
  {
    name: "r/30PlusSkinCare",
    count: 25,
    allNew: true,
    newPages: 3,
    hasDropped: false,
    pages: [
      { url: "https://reddit.com/r/30PlusSkinCare/comments/pqr/darkspots", title: "Dark spots without irritation", count: 15 },
      { url: "https://reddit.com/r/30PlusSkinCare/comments/stu/routine", title: "AM vitamin C routine", count: 10 },
    ],
  },
];

export const CITATION_GOOGLE_SHOPPING = {
  shopping: {
    totalCitations: 46,
    brandCount: 12,
    competitorCount: 28,
    productCounts: { all: 4, brand: 1, competitor: 2 },
    products: [
      { name: "Halo Vitamin C 20%", count: 18, attribution: "competitor" as const, competitorName: "Halo" },
      { name: "Lumen 10% Vitamin C", count: 12, attribution: "brand" as const },
      { name: "Fieldnote Gentle C", count: 10, attribution: "competitor" as const, competitorName: "Fieldnote" },
      { name: "Generic drugstore C", count: 6, attribution: "other" as const },
    ],
  },
  search: {
    totalCitations: 19,
    queryCount: 3,
    queries: [
      { query: "best vitamin c serum sensitive skin", count: 9 },
      { query: "lumen vs halo", count: 6 },
      { query: "cruelty free vitamin c", count: 4 },
    ],
  },
};

export const OPPORTUNITIES = {
  citationTotal: totalCitationCount(),
  summary: [
    "Lumen is out-cited by Halo on almost every unbranded serum question.",
    "Answers lean on Byrdie, Allure, and Reddit, where Halo has a page and Lumen usually does not.",
    "The open gaps are comparison pages and the sensitive-skin threads. The big roundups are slower.",
  ],
  items: [
    {
      category: "Creation",
      title: "Publish a plain Lumen vs Halo comparison",
      why: "The comparison prompt already mentions you, and the citations are Halo's own site. A neutral side-by-side gives assistants a second source.",
      prompts: ["lumen vs halo vitamin C", "halo serum alternatives"],
      yours: [] as string[],
      theirs: ["Halo clinical summary · halo.example"],
    },
    {
      category: "Creation",
      title: "Write the sensitive-skin vitamin C guide you want cited",
      why: "You show up in the answer, then the link goes to Byrdie. A single citable guide is the shortest way onto that prompt.",
      prompts: ["best vitamin C serum for sensitive skin", "how to fade dark spots without irritation"],
      yours: ["Lumen serum ingredients · lumen.example"],
      theirs: ["Best vitamin C for sensitive skin · byrdie.com"],
    },
    {
      category: "Existing content",
      title: "Refresh the ingredients page with the claims answers already make",
      why: "Cruelty-free and doesn't-sting are how models describe you. The ingredients URL is cited, and it doesn't say either thing clearly.",
      prompts: ["is lumen cruelty free"],
      yours: ["Lumen serum ingredients · lumen.example"],
      theirs: ["Cruelty-free check · allure.com"],
    },
    {
      category: "Outreach",
      title: "Get into the Byrdie and Allure roundups Halo owns",
      why: "Those two domains are the editorial citations on your highest-volume prompts. Halo is in them. You are the answer, not the link.",
      prompts: ["clean skincare brands worth it", "best vitamin C serum for sensitive skin"],
      yours: [] as string[],
      theirs: ["Best vitamin C serums, tested · byrdie.com", "Cruelty-free actives · allure.com"],
    },
    {
      category: "Social",
      title: "Answer the sting thread instead of hoping it cites you",
      why: "Reddit is a top cited domain, and the sensitive-skin thread is where you already win the wording.",
      prompts: ["best vitamin C serum for sensitive skin", "halo serum alternatives"],
      yours: [] as string[],
      theirs: ["Sensitive vitamin C thread · reddit.com"],
    },
  ],
};

