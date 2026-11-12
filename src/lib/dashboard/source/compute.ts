/**
 * Dashboard metrics from the agents server's daily counts. Pure and client-safe. The formulas are written in
 * docs/agents-system/06-ai-visibility.md section 3; the tests use them verbatim.
 *
 * Visibility(e)  = answers mentioning e / answers in scope
 * Share(e)       = answers mentioning e / sum over tracked entities of answers mentioning them
 * Sentiment(e)   = (positive + 0.5 x (neutral + mixed)) / mentions of e
 * Position(e)    = mean position over mentions of e (lower is better)
 * A daily point is the trailing 7 days ending that day. A window with no answers is null, never 0.
 */
import { COMPANY_COLORS, MODELS, type LandscapeCompany, type Metric, type ModelFilter, type ModelId, type PromptRow, type RangeDays, type Snapshot } from "../data";
import type { ShareEntry } from "../share-of-voice";
import type { PromptVisibilityRow, VisibilitySeries, VisibilityTotals } from "../visibility";
import type { MentionsView } from "./types";

export type Cell = { day: string; engineId: string; promptId: string; entityId: string; answers: number; mentioned: number; positionSum: number; positioned: number; positive: number; neutral: number; mixed: number; negative: number };
export type Rollups = {
  today: string; engines: string[]; lastRunAt: string | null;
  entities: { id: string; kind: "brand" | "competitor"; name: string; domains: string[]; enabled: boolean }[];
  prompts: { id: string; text: string; tags: string[]; enabled: boolean }[];
  cells: Cell[];
};
type Empty = { status: "empty"; reason: "no_brand" | "no_runs" };
type Sum = Omit<Cell, "day" | "engineId" | "promptId" | "entityId">;

const WINDOW = 7;
const MAX_RIVALS = 3;
const METRICS: Metric[] = ["visibility", "share", "sentiment", "position"];
const zero = (): Sum => ({ answers: 0, mentioned: 0, positionSum: 0, positioned: 0, positive: 0, neutral: 0, mixed: 0, negative: 0 });
const add = (s: Sum, c: Cell): Sum => { for (const k of Object.keys(s) as (keyof Sum)[]) s[k] += c[k]; return s; };
const sumOf = (cells: Cell[]): Sum => cells.reduce(add, zero());

const DAY_MS = 86_400_000;
const toDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const dayMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
/** The last n days, oldest first, ending on `today`. */
export const rangeDays = (today: string, n: number): string[] => Array.from({ length: n }, (_, i) => toDay(dayMs(today) - (n - 1 - i) * DAY_MS));

type M = { visibility: number | null; share: number | null; sentiment: number | null; position: number | null };
function metricsOf(own: Sum, allMentioned: number): M {
  return {
    visibility: own.answers > 0 ? own.mentioned / own.answers : null,
    share: allMentioned > 0 ? own.mentioned / allMentioned : null,
    sentiment: own.mentioned > 0 ? (own.positive + 0.5 * (own.neutral + own.mixed)) / own.mentioned : null,
    position: own.positioned > 0 ? own.positionSum / own.positioned : null,
  };
}
const nz = (v: number | null): number => (v === null ? 0 : v);

/** One entity's metric over the 7 days ending on `day`. Null when the window holds no answers for it. */
export function trailingMetric(cells: Cell[], entityId: string, day: string, metric: Metric, all?: Cell[]): number | null {
  const from = dayMs(day) - (WINDOW - 1) * DAY_MS;
  const inWin = (c: Cell) => dayMs(c.day) >= from && dayMs(c.day) <= dayMs(day);
  const own = sumOf(cells.filter((c) => c.entityId === entityId && inWin(c)));
  if (own.answers === 0) return null;
  const allMentioned = sumOf((all ?? cells).filter(inWin)).mentioned;
  return metricsOf(own, allMentioned)[metric];
}

/** Fill gaps with the last known value; before the first value there is nothing to carry, so 0 (the types hold numbers only). */
function carry(values: (number | null)[]): number[] {
  let last: number | null = null;
  return values.map((v) => { if (v !== null) last = v; return last ?? 0; });
}

const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const clampPct = (f: number) => Math.round(Math.min(1, Math.max(0, f)) * 100);

export function buildMentions(r: Rollups, range: RangeDays, model: ModelFilter): { status: "ok"; data: MentionsView } | Empty {
  const brandEnt = r.entities.find((e) => e.kind === "brand" && e.enabled);
  if (!brandEnt) return { status: "empty", reason: "no_brand" };
  const ents = [brandEnt, ...r.entities.filter((e) => e.kind === "competitor" && e.enabled)];
  const live = new Set(ents.map((e) => e.id));
  const days = rangeDays(r.today, range);
  const lo = dayMs(days[0]);
  const hi = dayMs(r.today);
  const scoped = r.cells.filter((c) => live.has(c.entityId) && (model === "all" || c.engineId === model));
  const inRange = scoped.filter((c) => dayMs(c.day) >= lo && dayMs(c.day) <= hi);
  if (inRange.length === 0) return { status: "empty", reason: "no_runs" };

  // Series start on the first day whose trailing window holds any answer.
  const firstWithData = days.findIndex((d) => scoped.some((c) => dayMs(c.day) <= dayMs(d) && dayMs(c.day) > dayMs(d) - WINDOW * DAY_MS));
  const dates = days.slice(Math.max(0, firstWithData));
  const seriesOf = (entityId: string, metric: Metric, cells: Cell[], all: Cell[]): number[] => carry(dates.map((d) => trailingMetric(cells.filter((c) => c.entityId === entityId), entityId, d, metric, all)));

  const totalsFor = (cells: Cell[], entityId: string): Record<Metric, number> => {
    const m = metricsOf(sumOf(cells.filter((c) => c.entityId === entityId)), sumOf(cells).mentioned);
    return { visibility: nz(m.visibility), share: nz(m.share), sentiment: nz(m.sentiment), position: nz(m.position) };
  };
  const companies: LandscapeCompany[] = ents.map((e) => ({
    name: e.name, domain: e.domains[0] ?? "", isBrand: e.id === brandEnt.id,
    totals: totalsFor(inRange, e.id),
    byModel: Object.fromEntries(MODELS.map((m) => [m.id, totalsFor(inRange.filter((c) => c.engineId === m.id), e.id)])) as Record<ModelId, Record<Metric, number>>,
    series: Object.fromEntries(METRICS.map((m) => [m, seriesOf(e.id, m, scoped, scoped)])) as Record<Metric, number[]>,
  }));
  const brand = companies[0];
  const brandAnswers = sumOf(inRange.filter((c) => c.entityId === brandEnt.id)).answers;
  const enabledPrompts = r.prompts.filter((p) => p.enabled);

  const cards = Object.fromEntries(METRICS.map((m) => {
    const v = brand.series[m];
    return [m, { value: v.at(-1) ?? 0, change: (v.at(-1) ?? 0) - (v[0] ?? 0), series: dates.map((date, i) => ({ date, value: v[i] })) }];
  })) as Snapshot["cards"];
  const snapshot: Snapshot = { dates, companies, cards, totalPrompts: enabledPrompts.length, totalRuns: brandAnswers, lastUpdatedAt: r.lastRunAt ?? `${r.today}T00:00:00.000Z` };

  // Per prompt: the brand and the busiest competitors.
  const colorOf = (id: string) => COMPANY_COLORS[Math.max(0, ents.findIndex((e) => e.id === id)) % COMPANY_COLORS.length];
  const promptRows: PromptVisibilityRow[] = [];
  const prompts: PromptRow[] = r.prompts.map((p) => {
    const cells = inRange.filter((c) => c.promptId === p.id);
    const allP = scoped.filter((c) => c.promptId === p.id);
    const own = sumOf(cells.filter((c) => c.entityId === brandEnt.id));
    const mm = metricsOf(own, sumOf(cells).mentioned);
    const brandSeries = carry(dates.map((d) => trailingMetric(allP, brandEnt.id, d, "visibility")));
    if (p.enabled && own.answers > 0) {
      const rival = ents.slice(1).map((e): VisibilitySeries => ({ id: slug(e.name), name: e.name, color: colorOf(e.id), isBrand: false, values: carry(dates.map((d) => trailingMetric(allP, e.id, d, "visibility"))).map(clampPct) }));
      const avg = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
      const top = rival.sort((a, b) => avg(b.values) - avg(a.values) || a.name.localeCompare(b.name)).slice(0, MAX_RIVALS);
      const brandPct = brandSeries.map(clampPct);
      const brandMentionPct = brandPct.at(-1) ?? 0;
      const competitorMentionPct = Math.max(0, ...rival.map((s) => s.values.at(-1) ?? 0));
      promptRows.push({
        id: p.id, value: p.text, tags: p.tags, position: nz(mm.position), mentions: own.mentioned, brandMentionPct, competitorMentionPct,
        averageWeightedMentions: (brandMentionPct / 100) * 2 + competitorMentionPct / 100,
        series: [...top, { id: slug(brandEnt.name), name: brandEnt.name, color: colorOf(brandEnt.id), isBrand: true, values: brandPct }],
      });
    }
    return {
      id: p.id, text: p.text, tags: p.tags, enabled: p.enabled, visibility: nz(mm.visibility), mentions: own.mentioned, sentiment: nz(mm.sentiment), position: nz(mm.position), series: brandSeries,
      byModel: Object.fromEntries(MODELS.map((m) => [m.id, nz(metricsOf(sumOf(cells.filter((c) => c.entityId === brandEnt.id && c.engineId === m.id)), 0).visibility)])) as Record<ModelId, number>,
    };
  });
  promptRows.sort((a, b) => b.averageWeightedMentions - a.averageWeightedMentions || a.value.localeCompare(b.value));

  const entries: ShareEntry[] = ents.map((e) => {
    const mine = inRange.filter((c) => c.entityId === e.id);
    const mentions = sumOf(mine).mentioned;
    return { name: e.name, domain: e.domains[0] ?? "", isBrand: e.id === brandEnt.id, mentions, share: 0, prompts: new Set(mine.filter((c) => c.mentioned > 0).map((c) => c.promptId)).size };
  });
  const total = entries.reduce((s, e) => s + e.mentions, 0);
  for (const e of entries) e.share = total === 0 ? 0 : e.mentions / total;
  entries.sort((a, b) => b.mentions - a.mentions || a.name.localeCompare(b.name));

  const totals: VisibilityTotals = {
    pct: Math.round(brand.totals.visibility * 100), prompts: promptRows.length, runs: brandAnswers, citations: 0, // citations arrive with V3
    series: dates.map((date, i) => ({ date, value: Math.round(brand.series.visibility[i] * 1000) / 10 })),
  };
  return { status: "ok", data: { snapshot, promptRows, totals, share: { entries, total }, prompts } };
}
