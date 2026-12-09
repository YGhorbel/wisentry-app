/** Sample brand for the dashboard UI. Figures are fixed so screens stay stable. */

export const BRAND = {
  name: "Lumen",
  domain: "lumen.example",
  website: "https://lumen.example",
  description:
    "DTC vitamin C serum for sensitive skin. Sample brand for the dashboard. Nothing here is a real customer.",
  org: "Northwind Studio",
  lastUpdatedAt: "2026-11-09T14:20:00.000Z",
};

/**
 * The answer engines, in the order and with the labels and terms of agents/src/visibility/engines.ts (a test keeps them equal).
 * gemini-ungrounded is a test engine with no web search, for internal tests only.
 */
export const MODELS = [
  { id: "chatgpt", label: "ChatGPT", terms: "needs_review" },
  { id: "claude", label: "Claude", terms: "needs_review" },
  { id: "gemini", label: "Gemini", terms: "blocked" },
  { id: "perplexity", label: "Perplexity", terms: "needs_review" },
  { id: "gemini-ungrounded", label: "Gemini (test engine, no web search)", terms: "internal_test_only" },
  { id: "google-ai-overview", label: "AI Overviews", terms: "blocked" },
] as const;

/**
 * Answer engines the agents server knows but the dashboard never shows: internal_test_only test engines. `gemini-ungrounded` has no web
 * search and returns no citations, so it is not a model filter and never feeds won-lost.
 */
export const TEST_ENGINES = [{ id: "gemini-ungrounded", label: "Gemini (test engine, no web search)" }] as const;

/** Every engine id the agents server accepts (agents/src/visibility/engines.ts; tests/dashboard-engines.test.ts fails on drift). */
export const ENGINE_IDS: readonly string[] = [...MODELS, ...TEST_ENGINES].map((e) => e.id);

export type ModelId = (typeof MODELS)[number]["id"];
export type ModelFilter = "all" | ModelId;
export type RangeDays = 7 | 30 | 90;
export type Metric = "visibility" | "share" | "sentiment" | "position";

export const METRICS: Metric[] = ["visibility", "share", "sentiment", "position"];

export const RANGES: { days: RangeDays; label: string }[] = [
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
  { days: 90, label: "90 days" },
];

const END = "2026-11-09";

function buildDates(n: number): string[] {
  const [y, m, d] = END.split("-").map(Number);
  const base = new Date(y, m - 1, d);
  const out: string[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(base);
    dt.setDate(base.getDate() - i);
    out.push(
      `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}-${String(dt.getDate()).padStart(2, "0")}`,
    );
  }
  return out;
}

export const DATES = buildDates(90);

const wave = (base: number, amp: number, phase: number, drift: number) =>
  DATES.map((_, i) => base + drift * i + amp * Math.sin(i / 5 + phase));

function endingAt(values: number[], target: number) {
  const shift = target - values[values.length - 1];
  return values.map((v) => Math.round((v + shift) * 1000) / 1000);
}

type Standing = {
  name: string;
  domain: string;
  isBrand: boolean;
  visibility: number;
  share: number;
  sentiment: number;
  position: number;
};

const STANDINGS: Standing[] = [
  { name: "Lumen", domain: "lumen.example", isBrand: true, visibility: 0.58, share: 0.29, sentiment: 0.71, position: 1.7 },
  { name: "Halo", domain: "halo.example", isBrand: false, visibility: 0.74, share: 0.33, sentiment: 0.54, position: 1.4 },
  { name: "Fieldnote", domain: "fieldnote.example", isBrand: false, visibility: 0.41, share: 0.16, sentiment: 0.62, position: 2.3 },
  { name: "Kindred", domain: "kindred.example", isBrand: false, visibility: 0.27, share: 0.1, sentiment: 0.48, position: 2.8 },
  { name: "Brightpath", domain: "brightpath.example", isBrand: false, visibility: 0.16, share: 0.07, sentiment: 0.44, position: 3.2 },
  { name: "Nimbus", domain: "nimbus.example", isBrand: false, visibility: 0.11, share: 0.05, sentiment: 0.39, position: 3.6 },
];

export const COMPANY_COLORS = ["#0a6cff", "#7c3aed", "#db2777", "#059669", "#d97706", "#64748b"];

export function companyColor(name: string) {
  const i = STANDINGS.findIndex((c) => c.name === name);
  return COMPANY_COLORS[i] ?? "#94a3b8";
}

type Totals = Record<Metric, number>;

type Company = {
  name: string;
  domain: string;
  isBrand: boolean;
  totals: Totals;
  byModel: Record<ModelId, Totals>;
  series: Record<Metric, number[]>;
};

function buildCompany(c: Standing, ci: number): Company {
  const byModel = Object.fromEntries(
    MODELS.map((model, mi) => {
      const wobble = Math.sin((ci + 3) * (mi + 1)) * 0.1;
      return [
        model.id,
        {
          visibility: Math.min(0.95, Math.max(0.02, c.visibility * (1 + wobble))),
          share: Math.min(0.6, Math.max(0.01, c.share * (1 + wobble * 0.8))),
          sentiment: Math.min(0.95, Math.max(0.05, c.sentiment * (1 + wobble * 0.4))),
          position: Math.max(1, c.position * (1 + wobble * 0.35)),
        },
      ];
    }),
  ) as Record<ModelId, Totals>;

  return {
    name: c.name,
    domain: c.domain,
    isBrand: c.isBrand,
    totals: { visibility: c.visibility, share: c.share, sentiment: c.sentiment, position: c.position },
    byModel,
    series: {
      visibility: endingAt(wave(c.visibility - 0.06, 0.03, ci, 0.0007), c.visibility),
      share: endingAt(wave(c.share - 0.03, 0.015, ci + 1, 0.00035), c.share),
      sentiment: endingAt(wave(c.sentiment - 0.04, 0.025, ci + 2, 0.0004), c.sentiment),
      position: endingAt(wave(c.position + 0.25, 0.12, ci + 3, -0.003), c.position),
    },
  };
}

const COMPANIES = STANDINGS.map(buildCompany);

export type MetricMeta = {
  label: string;
  short: string;
  abbr?: string;
  info: string;
  href: string;
  format: (value: number) => string;
  formatChange: (change: number) => string;
  grade: (value: number, rank: number) => "good" | "fair" | "poor";
};

const percent = (value: number) => `${Math.round(value * 100)}%`;
const points = (change: number) => `${Math.abs(Math.round(change * 100))}pt`;

export const METRIC_META: Record<Metric, MetricMeta> = {
  visibility: {
    label: "AI Visibility",
    short: "Visibility",
    info: "The share of AI answers to your prompts that mention your brand.",
    href: "/dashboard/mentions?tab=visibility",
    format: percent,
    formatChange: points,
    grade: (value) => (value > 0.75 ? "good" : value > 0.45 ? "fair" : "poor"),
  },
  share: {
    label: "Share of Voice",
    short: "Share of Voice",
    abbr: "SoV",
    info: "Your brand's share of every mention of you and your tracked competitors.",
    href: "/dashboard/mentions?tab=share",
    format: percent,
    formatChange: points,
    grade: (_value, rank) => (rank === 1 ? "good" : rank <= 3 ? "fair" : "poor"),
  },
  sentiment: {
    label: "Sentiment",
    short: "Sentiment",
    info: "How favorably AI talks about your brand when it mentions you, from 0 to 100. 50 is neutral.",
    href: "/dashboard/answers?tab=sentiment",
    format: (value) => `${Math.round(value * 100)}`,
    formatChange: (change) => `${Math.abs(Math.round(change * 100))}`,
    grade: (value) => (value >= 0.65 ? "good" : value >= 0.5 ? "fair" : "poor"),
  },
  position: {
    label: "Position",
    short: "Position",
    info: "Where your brand comes among the tracked companies an answer names. 1 means named first.",
    href: "/dashboard/mentions?tab=visibility",
    format: (value) => value.toFixed(1),
    formatChange: (change) => Math.abs(change).toFixed(1),
    grade: (value) => (value <= 1.5 ? "good" : value <= 2.5 ? "fair" : "poor"),
  },
};

export const GRADE_STYLES = {
  good: { card: "bg-emerald-50 border-emerald-200", text: "text-emerald-700", stroke: "#059669", fill: "#a7f3d0" },
  fair: { card: "bg-amber-50 border-amber-200", text: "text-amber-700", stroke: "#d97706", fill: "#fde68a" },
  poor: { card: "bg-rose-50 border-rose-200", text: "text-rose-700", stroke: "#e11d48", fill: "#fecdd3" },
} as const;

export function lowerIsBetter(metric: Metric) {
  return metric === "position";
}

export type LandscapeCompany = {
  name: string;
  domain: string;
  isBrand: boolean;
  totals: Totals;
  byModel: Record<ModelId, Totals>;
  series: Record<Metric, number[]>;
};

export type Snapshot = {
  dates: string[];
  companies: LandscapeCompany[];
  cards: Record<Metric, { value: number; change: number; series: { date: string; value: number }[] }>;
  totalPrompts: number;
  totalRuns: number;
  lastUpdatedAt: string;
};

function targetOf(company: Company, metric: Metric, model: ModelFilter) {
  return model === "all" ? company.totals[metric] : company.byModel[model][metric];
}

export function snapshot(range: RangeDays, model: ModelFilter): Snapshot {
  const dates = DATES.slice(-range);
  const companies: LandscapeCompany[] = COMPANIES.map((company) => {
    const series = {} as Record<Metric, number[]>;
    const totals = {} as Totals;
    for (const metric of METRICS) {
      const target = targetOf(company, metric, model);
      totals[metric] = target;
      series[metric] = endingAt(company.series[metric], target).slice(-range);
    }
    return { ...company, totals, series };
  });

  const brand = companies[0];
  const cards = {} as Snapshot["cards"];
  for (const metric of METRICS) {
    const values = brand.series[metric];
    cards[metric] = {
      value: values[values.length - 1],
      change: values[values.length - 1] - values[0],
      series: dates.map((date, i) => ({ date, value: values[i] })),
    };
  }

  return {
    dates,
    companies,
    cards,
    totalPrompts: PROMPTS.length,
    totalRuns: Math.round(1860 * (range / 30)),
    lastUpdatedAt: BRAND.lastUpdatedAt,
  };
}

export function brandRank(companies: { totals: Totals; isBrand: boolean }[], metric: Metric) {
  const sorted = [...companies].sort((a, b) => {
    const sign = lowerIsBetter(metric) ? 1 : -1;
    return sign * (a.totals[metric] - b.totals[metric]);
  });
  return sorted.findIndex((c) => c.isBrand) + 1;
}

export type PromptRow = {
  id: string;
  text: string;
  tags: string[];
  enabled: boolean;
  visibility: number;
  mentions: number;
  sentiment: number;
  position: number;
  series: number[];
  byModel: Record<ModelId, number>;
};

const PROMPT_SEED: { text: string; tags: string[]; visibility: number; sentiment: number; position: number }[] = [
  { text: "best vitamin C serum for sensitive skin", tags: ["serum"], visibility: 0.72, sentiment: 0.78, position: 1.4 },
  { text: "lumen vs halo vitamin C", tags: ["comparison", "brand"], visibility: 0.91, sentiment: 0.64, position: 1.2 },
  { text: "gentle retinol for beginners", tags: ["routine"], visibility: 0.34, sentiment: 0.7, position: 2.6 },
  { text: "clean skincare brands worth it", tags: ["brand"], visibility: 0.48, sentiment: 0.74, position: 2.1 },
  { text: "how to fade dark spots without irritation", tags: ["serum"], visibility: 0.41, sentiment: 0.69, position: 2.2 },
  { text: "is lumen cruelty free", tags: ["brand"], visibility: 0.96, sentiment: 0.88, position: 1.1 },
  { text: "drugstore vs prestige vitamin C", tags: ["comparison"], visibility: 0.22, sentiment: 0.51, position: 3.1 },
  { text: "skincare routine for combination skin", tags: ["routine"], visibility: 0.29, sentiment: 0.66, position: 2.8 },
  { text: "vitamin C serum that doesn't pill", tags: ["serum"], visibility: 0.55, sentiment: 0.73, position: 1.9 },
  { text: "halo serum alternatives", tags: ["comparison"], visibility: 0.63, sentiment: 0.6, position: 1.8 },
];

export const PROMPTS: PromptRow[] = PROMPT_SEED.map((p, i) => {
  const byModel = Object.fromEntries(
    MODELS.map((model, mi) => {
      const wobble = Math.sin((i + 1) * (mi + 2)) * 0.12;
      return [model.id, Math.min(0.98, Math.max(0.04, p.visibility * (1 + wobble)))];
    }),
  ) as Record<ModelId, number>;
  return {
    id: `p${i + 1}`,
    text: p.text,
    tags: p.tags,
    enabled: i !== 6,
    visibility: p.visibility,
    mentions: 40 + ((i * 17) % 90),
    sentiment: p.sentiment,
    position: p.position,
    series: endingAt(wave(p.visibility - 0.05, 0.04, i, 0.0006), p.visibility),
    byModel,
  };
});

export const TAGS = ["serum", "comparison", "routine", "brand"];

export function promptVisibility(prompt: PromptRow, model: ModelFilter) {
  return model === "all" ? prompt.visibility : prompt.byModel[model];
}

export const COMPETITORS = STANDINGS.filter((c) => !c.isBrand).map((c) => ({
  name: c.name,
  domain: c.domain,
}));

export function modelLabel(id: string) {
  return MODELS.find((m) => m.id === id)?.label ?? id;
}

export function formatShortDate(iso: string) {
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric" });
}

export function formatWhen(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}
