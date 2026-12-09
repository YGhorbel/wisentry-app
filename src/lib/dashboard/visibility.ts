/**
 * Visibility logic adapted from Elmo (prompt ordering, chart edge extension,
 * per-prompt brand vs competitor series, headline rollup). Wisentry has no run
 * ledger, so everything derives from the sample snapshot.
 */

import { totalCitationCount } from "./content";
import {
  METRIC_META,
  PROMPTS,
  companyColor,
  promptVisibility,
  snapshot,
  type ModelFilter,
  type PromptRow,
  type RangeDays,
} from "./data";

export const PROMPT_ORDER_OPTIONS = [
  { value: "default", label: "Default" },
  { value: "brand-desc", label: "Brand Visibility ↓" },
  { value: "brand-asc", label: "Brand Visibility ↑" },
  { value: "competitor-desc", label: "Competitor Visibility ↓" },
  { value: "competitor-asc", label: "Competitor Visibility ↑" },
  { value: "prompt-asc", label: "Prompt A–Z" },
  { value: "prompt-desc", label: "Prompt Z–A" },
] as const;

export type PromptOrder = (typeof PROMPT_ORDER_OPTIONS)[number]["value"];
export const DEFAULT_PROMPT_ORDER: PromptOrder = "default";

const ORDER_VALUES = PROMPT_ORDER_OPTIONS.map((option) => option.value) as readonly string[];

export function coercePromptOrder(raw: unknown): PromptOrder {
  return ORDER_VALUES.includes(raw as string) ? (raw as PromptOrder) : DEFAULT_PROMPT_ORDER;
}

export interface OrderablePrompt {
  value: string;
  brandMentionPct: number;
  competitorMentionPct: number;
  averageWeightedMentions: number;
}

export function orderPrompts<T extends OrderablePrompt>(prompts: T[], order: PromptOrder): T[] {
  if (order === "default") return prompts;
  const byValue = (a: T, b: T) => a.value.localeCompare(b.value);
  const sorted = [...prompts];
  switch (order) {
    case "brand-desc":
      sorted.sort(
        (a, b) =>
          b.brandMentionPct - a.brandMentionPct ||
          b.averageWeightedMentions - a.averageWeightedMentions ||
          byValue(a, b),
      );
      break;
    case "brand-asc":
      sorted.sort(
        (a, b) =>
          a.brandMentionPct - b.brandMentionPct ||
          a.averageWeightedMentions - b.averageWeightedMentions ||
          byValue(a, b),
      );
      break;
    case "competitor-desc":
      sorted.sort((a, b) => b.competitorMentionPct - a.competitorMentionPct || byValue(a, b));
      break;
    case "competitor-asc":
      sorted.sort((a, b) => a.competitorMentionPct - b.competitorMentionPct || byValue(a, b));
      break;
    case "prompt-asc":
      sorted.sort(byValue);
      break;
    case "prompt-desc":
      sorted.sort((a, b) => byValue(b, a));
      break;
  }
  return sorted;
}

export type VisibilityGrade = "good" | "fair" | "poor";

export function visibilityGrade(pct: number): VisibilityGrade {
  return METRIC_META.visibility.grade(pct / 100, 1);
}

export type VisibilitySeries = {
  id: string;
  name: string;
  color: string;
  isBrand: boolean;
  values: number[];
};

export type PromptVisibilityRow = OrderablePrompt & {
  id: string;
  tags: string[];
  position: number;
  mentions: number;
  series: VisibilitySeries[];
};

const MAX_COMPETITORS = 3;

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const clampPct = (fraction: number) => Math.round(Math.min(1, Math.max(0, fraction)) * 100);

function average(values: number[]) {
  let sum = 0;
  for (const value of values) sum += value;
  return values.length === 0 ? 0 : sum / values.length;
}

/** Stable per-prompt multiplier so competitor lines differ between prompts. */
const competitorFactor = (promptIndex: number) => 0.7 + ((promptIndex * 5) % 7) * 0.09;

function brandValues(prompt: PromptRow, range: RangeDays, model: ModelFilter): number[] {
  const sliced = prompt.series.slice(-range);
  const shift = promptVisibility(prompt, model) - (sliced[sliced.length - 1] ?? 0);
  return sliced.map((value) => clampPct(value + shift));
}

/** Elmo's default order: prompts with data first, by weighted mentions, then A–Z. */
function byWeightedThenName(a: PromptVisibilityRow, b: PromptVisibilityRow) {
  return b.averageWeightedMentions - a.averageWeightedMentions || a.value.localeCompare(b.value);
}

export function promptVisibilityRows(range: RangeDays, model: ModelFilter): PromptVisibilityRow[] {
  const data = snapshot(range, model);
  const brandCompany = data.companies.find((company) => company.isBrand);
  const competitors = data.companies.filter((company) => !company.isBrand);

  const rows = PROMPTS.flatMap((prompt, index): PromptVisibilityRow[] => {
    if (!prompt.enabled) return [];
    const factor = competitorFactor(index);
    const rivals: VisibilitySeries[] = competitors.map((company) => ({
      id: slug(company.name),
      name: company.name,
      color: companyColor(company.name),
      isBrand: false,
      values: company.series.visibility.map((value) => clampPct(value * factor)),
    }));
    const top = [...rivals]
      .sort((a, b) => average(b.values) - average(a.values) || a.name.localeCompare(b.name))
      .slice(0, MAX_COMPETITORS);
    const values = brandValues(prompt, range, model);
    const brand: VisibilitySeries = {
      id: slug(brandCompany?.name ?? "brand"),
      name: brandCompany?.name ?? "Brand",
      color: companyColor(brandCompany?.name ?? ""),
      isBrand: true,
      values,
    };
    const brandMentionPct = values[values.length - 1] ?? 0;
    const competitorMentionPct = Math.max(0, ...rivals.map((series) => series.values.at(-1) ?? 0));
    return [
      {
        id: prompt.id,
        value: prompt.text,
        tags: prompt.tags,
        position: prompt.position,
        mentions: prompt.mentions,
        brandMentionPct,
        competitorMentionPct,
        averageWeightedMentions: (brandMentionPct / 100) * 2 + competitorMentionPct / 100,
        series: [...top, brand],
      },
    ];
  });

  return rows.sort(byWeightedThenName);
}

export type VisibilityTotals = {
  pct: number;
  prompts: number;
  runs: number;
  citations: number;
  series: { date: string; value: number }[];
};

const ENABLED_MENTIONS = PROMPTS.filter((prompt) => prompt.enabled).reduce((sum, prompt) => sum + prompt.mentions, 0);

const mentionsOf = (rows: PromptVisibilityRow[]) => rows.reduce((sum, row) => sum + row.mentions, 0);

/** The brand's line across the rows, weighted by each row's mentions. */
function weightedSeries(dates: string[], rows: PromptVisibilityRow[]) {
  const weight = mentionsOf(rows);
  return dates.map((date, index) => {
    if (weight === 0) return { date, value: 0 };
    let acc = 0;
    for (const row of rows) acc += (row.series.find((item) => item.isBrand)?.values[index] ?? 0) * row.mentions;
    return { date, value: Math.round((acc / weight) * 10) / 10 };
  });
}

/** Headline rollup of the visible prompts, mention-weighted. */
export function visibilityTotals(range: RangeDays, rows: PromptVisibilityRow[]): VisibilityTotals {
  const { dates, totalRuns } = snapshot(range, "all");
  const share = ENABLED_MENTIONS === 0 ? 0 : mentionsOf(rows) / ENABLED_MENTIONS;
  const series = weightedSeries(dates, rows);
  return {
    pct: Math.round(series[series.length - 1]?.value ?? 0),
    prompts: rows.length,
    runs: Math.round(totalRuns * share),
    citations: Math.round(totalCitationCount() * share),
    series,
  };
}

/**
 * The same rollup over live rows. With every row shown it is the source's own totals; a filtered set
 * (search, tag, one prompt) is weighted by its share of the live mentions, never by the sample numbers.
 */
export function liveVisibilityTotals(
  view: { promptRows: PromptVisibilityRow[]; totals: VisibilityTotals; snapshot: { dates: string[] } },
  rows: PromptVisibilityRow[],
): VisibilityTotals {
  const shown = new Set(rows.map((row) => row.id));
  if (view.promptRows.length === shown.size && view.promptRows.every((row) => shown.has(row.id))) return view.totals;
  const all = mentionsOf(view.promptRows);
  const share = all === 0 ? 0 : mentionsOf(rows) / all;
  const series = weightedSeries(view.snapshot.dates, rows);
  return {
    pct: Math.round(series[series.length - 1]?.value ?? 0),
    prompts: rows.length,
    runs: Math.round(view.totals.runs * share),
    citations: Math.round(view.totals.citations * share),
    series,
  };
}
