/**
 * Visualise service (brick ST2, issue #129). Code only, no model: given a widget id from the dashboard registry and a project, it
 * reads the existing V1 dashboard contract (`DashboardSource`, sample today and live later) and returns a typed Studio panel item.
 * Covers share of voice, visibility and sentiment (from the mentions view) and, since #177 item 3, competitor changes (a list from
 * the competitor page review). Unknown ids are rejected before any read. Empty and error states pass through; numbers are never invented. Logs: this file does not log, and error codes carry no message text.
 */
import { z } from "zod";
import { isWidgetId } from "@/lib/dashboard/widget-registry";
import { shareSlices } from "@/lib/dashboard/share-of-voice";
import type { DashboardSource, MentionsView, Sourced } from "@/lib/dashboard/source/types";
import type { CompetitorChangesView } from "@/lib/dashboard/source/gtm-types";
import type { ModelFilter, RangeDays } from "@/lib/dashboard/data";
import { MODELS } from "@/lib/dashboard/data";
import { WON_LOST_CHANGES_MAX, wonLostChanges } from "@/lib/dashboard/won-lost";
import { CompetitorChangesDataSchema, competitorChangesData } from "./competitor-changes";
import { PanelItemSchema, type PanelItem, type PanelSource } from "./types";

export const VISUALISE_WIDGETS = ["share", "visibility", "sentiment", "competitor-changes"] as const;
export type VisualiseWidget = (typeof VISUALISE_WIDGETS)[number];

const unit = z.number().min(0).max(1);
const common = { range: z.union([z.literal(7), z.literal(30), z.literal(90)]), model: z.string().min(1) };
const names = z.array(z.string().min(1)).max(20);
/**
 * "What changed?" (#177): per tracked question, where the brand or a competitor started or stopped being named, with the API answer
 * it comes from. Optional: absent when the won and lost read failed. Comes from the same Mentions view, no model.
 */
export const ChangesSchema = z.array(z.object({
  prompt: z.string().min(1), model: z.string().min(1), outcome: z.enum(["won", "lost", "none"]), brand: z.enum(["started", "stopped"]).nullable(),
  competitorsStarted: names, competitorsStopped: names, when: z.string().min(1), answerId: z.string().min(1), surface: z.literal("api"),
})).max(WON_LOST_CHANGES_MAX);
export type WhatChanged = z.infer<typeof ChangesSchema>;

/** `data` for the share widget: brand plus the top competitors, the long tail folded into "Others". `value` is mentions, `share` is 0 to 1. */
export const ShareDataSchema = z.object({
  ...common, total: z.number().int().min(0),
  slices: z.array(z.object({ name: z.string().min(1), value: z.number().int().min(0), share: unit, isBrand: z.boolean() })),
  changes: ChangesSchema.optional(),
});
/** `data` for the visibility widget: the share of answers that named each company, 0 to 1, best first. */
export const VisibilityDataSchema = z.object({
  ...common, rows: z.array(z.object({ name: z.string().min(1), domain: z.string(), isBrand: z.boolean(), visibility: unit })),
  changes: ChangesSchema.optional(),
});
/** `data` for the sentiment widget: the brand's score now, its change over the range, and the daily series. Scores are 0 to 1. */
export const SentimentDataSchema = z.object({
  ...common, brandScore: unit, change: z.number(),
  series: z.array(z.object({ date: z.string().min(1), value: unit })),
  rows: z.array(z.object({ name: z.string().min(1), isBrand: z.boolean(), score: unit })),
});
export type ShareData = z.infer<typeof ShareDataSchema>;
export type VisibilityData = z.infer<typeof VisibilityDataSchema>;
export type SentimentData = z.infer<typeof SentimentDataSchema>;

const InputSchema = z.object({
  projectId: z.string().min(1), range: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  model: z.enum(["all", ...MODELS.map((m) => m.id)] as [string, ...string[]]),
});

export type VisualiseInput = { projectId: string; widgetId: string; range?: RangeDays; model?: ModelFilter };
export type VisualiseResult =
  | { status: "ok"; item: PanelItem }
  | { status: "empty"; reason: "no_brand" | "no_runs" | "no_data" }
  | { status: "error"; code: "unknown_widget" | "unsupported_widget" | "bad_input" | "unavailable" | "rate_limited" | "bad_data" };

const clamp = (n: number) => Math.min(1, Math.max(0, n));
const round = (n: number) => Math.round(n * 10000) / 10000;

type MentionsWidget = Exclude<VisualiseWidget, "competitor-changes">;

function build(widget: MentionsWidget, m: MentionsView, range: RangeDays, model: string): { title: string; data: unknown } {
  const ctx = { range, model };
  const changes = m.wonLost ? { changes: wonLostChanges(m.wonLost) } : {};
  if (widget === "share") {
    const slices = shareSlices(m.share.entries);
    const total = slices.reduce((s, x) => s + x.value, 0);
    return {
      title: `Share of voice, ${range} days`,
      data: { ...ctx, total, slices: slices.map((s) => ({ name: s.name, value: s.value, share: total === 0 ? 0 : round(s.value / total), isBrand: s.emphasis })), ...changes },
    };
  }
  if (widget === "visibility") {
    const rows = m.snapshot.companies.map((c) => ({ name: c.name, domain: c.domain, isBrand: c.isBrand, visibility: round(clamp(c.totals.visibility)) }));
    rows.sort((a, b) => b.visibility - a.visibility || a.name.localeCompare(b.name));
    return { title: `Visibility by brand, ${range} days`, data: { ...ctx, rows, ...changes } };
  }
  const card = m.snapshot.cards.sentiment;
  return {
    title: `Sentiment, ${range} days`,
    data: {
      ...ctx, brandScore: round(clamp(card.value)), change: round(card.change),
      series: card.series.map((p) => ({ date: p.date, value: round(clamp(p.value)) })),
      rows: m.snapshot.companies.map((c) => ({ name: c.name, isBrand: c.isBrand, score: round(clamp(c.totals.sentiment)) })),
    },
  };
}

const SCHEMAS = {
  share: ShareDataSchema, visibility: VisibilityDataSchema, sentiment: SentimentDataSchema, "competitor-changes": CompetitorChangesDataSchema,
} as const;

type Built = { title: string; data: unknown; source: PanelSource; asOf: string; isSample: boolean };
type Read = { status: "ok"; built: Built } | Exclude<VisualiseResult, { status: "ok" }>;

/** One read of the dashboard contract for the widget: the competitor page review for competitor changes, the mentions view otherwise. */
async function read(source: DashboardSource, widget: VisualiseWidget, q: { projectId: string; range: RangeDays; model: ModelFilter }): Promise<Read> {
  let res: Sourced<unknown>;
  try {
    res = widget === "competitor-changes" ? await source.competitorChanges(q) : await source.mentions(q);
  } catch {
    return { status: "error", code: "unavailable" };
  }
  if (res.status === "empty") return { status: "empty", reason: res.reason };
  if (res.status === "error") return { status: "error", code: res.code };
  const { isSample, asOf } = res;
  if (widget === "competitor-changes") {
    const from: PanelSource = isSample ? { kind: "sample", label: "[SAMPLE] example competitor pages" } : { kind: "page_watch", label: "Competitor page watch" };
    return { status: "ok", built: { ...competitorChangesData(res.data as CompetitorChangesView, q.range, q.model), source: from, asOf, isSample } };
  }
  const from: PanelSource = isSample ? { kind: "sample", label: "[SAMPLE] example visibility runs" } : { kind: "visibility_runs", label: "Visibility runs" };
  return { status: "ok", built: { ...build(widget, res.data as MentionsView, q.range, q.model), source: from, asOf, isSample } };
}

export async function visualise(source: DashboardSource, input: VisualiseInput): Promise<VisualiseResult> {
  if (!isWidgetId(input.widgetId)) return { status: "error", code: "unknown_widget" };
  const widget = (VISUALISE_WIDGETS as readonly string[]).includes(input.widgetId) ? (input.widgetId as VisualiseWidget) : null;
  if (!widget) return { status: "error", code: "unsupported_widget" };
  const parsed = InputSchema.safeParse({ projectId: input.projectId, range: input.range ?? 30, model: input.model ?? "all" });
  if (!parsed.success) return { status: "error", code: "bad_input" };
  const { projectId, range, model } = parsed.data;

  const r = await read(source, widget, { projectId, range, model: model as ModelFilter });
  if (r.status !== "ok") return r;
  const { title, data, isSample } = r.built;
  const checked = SCHEMAS[widget].safeParse(data);
  if (!checked.success) return { status: "error", code: "bad_data" };
  const item = PanelItemSchema.safeParse({
    id: `pnl_${widget}_${range}_${model}`,
    widgetId: widget,
    title: isSample ? `[SAMPLE] ${title}` : title,
    data: checked.data,
    source: r.built.source,
    refreshedAt: r.built.asOf, sample: isSample,
  });
  return item.success ? { status: "ok", item: item.data } : { status: "error", code: "bad_data" };
}
