"use client";

import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Pie, PieChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import {
  ANSWERS,
  CITATION_CATEGORIES,
  CITATION_CATEGORY_META,
  CITATION_CONTENT_GAPS,
  CITATION_DOMAINS,
  CITATION_PAGE_TYPES,
  CITATION_PAGE_TYPE_META,
  CITATION_SUBREDDITS,
  CITATION_URLS,
  CITATION_WHATS_CHANGED,
  FANOUT,
  FANOUT_STATS as SAMPLE_FANOUT_STATS,
  FANOUT_TOP_QUERIES,
  FANOUT_WORD_CHANGES,
  OPPORTUNITIES,
  citationCategoryTrend,
  citationPageTypeTrend,
  totalCitationCount,
  type CitationCategoryKey,
} from "@/lib/dashboard/content";
import {
  METRIC_META,
  METRICS,
  PROMPTS,
  companyColor,
  lowerIsBetter,
  modelLabel,
  promptVisibility,
  snapshot,
  type Metric,
  type ModelFilter,
  type RangeDays,
} from "@/lib/dashboard/data";
import {
  CROSS_CHANNEL,
  SEO_BACKLINKS,
  SEO_COUNTRIES,
  SEO_DEVICES,
  SEO_KEYWORDS,
  SEO_PAGES,
  SEO_SUMMARY as SAMPLE_SEO_SUMMARY,
  SEO_TECHNICAL,
  SEO_TRAFFIC_SERIES,
} from "@/lib/dashboard/seo-data";
import { shareOfVoiceEntries, shareSlices } from "@/lib/dashboard/share-of-voice";
import type { CitationPageTypeTrendPoint } from "@/lib/dashboard/source/types";
import { promptVisibilityRows, visibilityTotals } from "@/lib/dashboard/visibility";
import type { WidgetId } from "@/lib/dashboard/widget-registry";
import { cn } from "@/lib/utils";
import { LiveGate, useBoardData, useLive } from "./board-data";
import { ChartFilters, HeadlineCards, Mark, ModelGrid, Panel, Spark, TrendChart } from "./chrome";
import { CompetitorChangesWidget } from "./competitor-changes";
import { EngineLabel, ExternalLink } from "./engine-answer";
import { PersonaCardsWidget } from "./persona-cards";
import { RingChart } from "./ring-chart";
import { useDashFilters } from "./shell";
import { VisibilityBar } from "./visibility-bar";
import { WonLostWidget } from "./won-lost";
import { WidgetChartSlot, useVisibleCount, useWidgetFit } from "./widget-fit";

/** Shell already shows the widget title — only extras (filters/links) here. Always compact so board cells never scroll. */
function FitPanel({
  extra,
  children,
  className,
}: {
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Panel extra={extra} className={className} compact>
      {children}
    </Panel>
  );
}

const seoChartConfig = {
  clicks: { label: "Clicks", color: "var(--chart-1)" },
  impressions: { label: "Impressions", color: "var(--chart-2)" },
} satisfies ChartConfig;

const deviceConfig = {
  clicks: { label: "Clicks", color: "var(--chart-1)" },
} satisfies ChartConfig;

const SIDES = ["positive", "mixed", "neutral", "negative"] as const;
const SENTIMENT_COLORS: Record<(typeof SIDES)[number], string> = {
  positive: "var(--chart-2)",
  mixed: "var(--chart-3)",
  neutral: "var(--chart-4)",
  negative: "var(--chart-5)",
};

/** Live mode: the founder's own data, or an honest empty or pending state (LiveGate). Sample mode: unchanged. */
export function BoardWidget({ id }: { id: WidgetId }) {
  return (
    <LiveGate id={id}>
      <WidgetBody id={id} />
    </LiveGate>
  );
}

function countSentiments(answers: { sentiment: string }[]) {
  const counts = { positive: 0, neutral: 0, mixed: 0, negative: 0 };
  for (const a of answers) if (a.sentiment in counts) counts[a.sentiment as keyof typeof counts] += 1;
  return counts;
}

/** The live Mentions snapshot (computed on the server for this range and model), or the sample one. */
function useSnap(range: RangeDays, model: ModelFilter) {
  return useLive("mentions")?.snapshot ?? snapshot(range, model);
}

function WidgetBody({ id }: { id: WidgetId }) {
  switch (id) {
    case "kpis":
      return <KpisWidget />;
    case "landscape":
      return <LandscapeWidget />;
    case "visibility":
      return <VisibilityWidget />;
    case "share":
      return <ShareWidget />;
    case "prompt-visibility":
      return <PromptVisibilityWidget />;
    case "sov-leaderboard":
      return <SovLeaderboardWidget />;
    case "sentiment":
      return <SentimentWidget />;
    case "sentiment-by-model":
      return <SentimentByModelWidget />;
    case "responses":
      return <ResponsesWidget />;
    case "sentiment-quotes":
      return <SentimentQuotesWidget />;
    case "citations":
      return <CitationsWidget />;
    case "citation-categories":
      return <CitationCategoriesWidget />;
    case "citation-page-types":
      return <CitationPageTypesWidget />;
    case "citation-urls":
      return <CitationUrlsWidget />;
    case "citation-changes":
      return <CitationChangesWidget />;
    case "content-gaps":
      return <ContentGapsWidget />;
    case "opportunities":
      return <OpportunitiesWidget />;
    case "citation-reddit":
      return <CitationRedditWidget />;
    case "fanout":
      return <FanoutWidget />;
    case "fanout-prompts":
      return <FanoutPromptsWidget />;
    case "top-queries":
      return <TopQueriesWidget />;
    case "query-words":
      return <QueryWordsWidget />;
    case "seo":
      return <SeoWidget />;
    case "seo-devices":
      return <SeoDevicesWidget />;
    case "seo-countries":
      return <SeoCountriesWidget />;
    case "keywords":
      return <KeywordsWidget />;
    case "pages":
      return <PagesWidget />;
    case "technical":
      return <TechnicalWidget />;
    case "backlinks":
      return <BacklinksWidget />;
    case "cross":
      return <CrossWidget />;
    case "emerging":
      return <EmergingWidget />;
    case "competitor-changes":
      return <CompetitorChangesWidget />;
    case "won-lost":
      return <WonLostWidget />;
    case "persona-cards":
      return <PersonaCardsWidget />;
    default: {
      const _exhaustive: never = id;
      return _exhaustive;
    }
  }
}

function KpisWidget() {
  const { model, range } = useDashFilters();
  const { density, height } = useWidgetFit();
  const data = useSnap(range, model);
  const live = useBoardData() !== null;
  const src = useLive("sources");
  const seo = useLive("seo");
  // Live: real figures only, "—" for what has no data yet. Sample: the sample figures.
  const domains = live ? src?.domains ?? [] : CITATION_DOMAINS;
  const citationTotal = live ? (src ? domains.reduce((sum, d) => sum + d.count, 0) : null) : totalCitationCount();
  const gsc = live ? (seo?.coverage?.gsc ? seo.summary : null) : SAMPLE_SEO_SUMMARY;
  const brand = data.companies.find((c) => c.isBrand);
  const showLinks = height >= 280;
  const linkCols =
    density === "xs" ? "grid-cols-2" : "grid-cols-2 @min-[520px]/widget:grid-cols-4";

  return (
    <div className="flex h-full min-h-0 flex-col gap-2 @min-[420px]/widget:gap-3">
      <div className="min-h-0 shrink">
        <HeadlineCards cards={data.cards} companies={data.companies} density={density} />
      </div>
      {showLinks ? (
        <div className={cn("grid min-h-0 min-w-0 flex-1 gap-2 content-start", linkCols)}>
          <KpiLink
            href="/dashboard/sources"
            label="Citation performance"
            value={citationTotal?.toLocaleString() ?? "—"}
            hint="Total citations across tracked answers"
            detail={`${domains.length} domains`}
            compact={density === "xs" || density === "sm"}
          />
          <KpiLink
            href="/dashboard/seo"
            label="Organic clicks"
            value={gsc?.clicks.toLocaleString() ?? "—"}
            hint={live ? "Search Console clicks in period" : "Sample Search Console clicks in period"}
            detail={gsc ? `${(gsc.clicksChange * 100).toFixed(0)}% vs prior` : "No Search Console data yet"}
            compact={density === "xs" || density === "sm"}
          />
          <KpiLink
            href="/dashboard/seo"
            label="Organic impressions"
            value={gsc?.impressions.toLocaleString() ?? "—"}
            hint={live ? "Search Console impressions" : "Sample Search Console impressions"}
            detail={gsc ? `CTR ${(gsc.ctr * 100).toFixed(1)}%` : "No Search Console data yet"}
            compact={density === "xs" || density === "sm"}
          />
          <KpiLink
            href="/dashboard/mentions"
            label="GEO performance"
            value={brand ? `${Math.round(brand.totals.visibility * 100)}%` : "—"}
            hint="Brand visibility in AI answers"
            detail={`SoV ${brand ? Math.round(brand.totals.share * 100) : "—"}%`}
            compact={density === "xs" || density === "sm"}
          />
        </div>
      ) : null}
    </div>
  );
}

function LandscapeWidget() {
  const { model, range } = useDashFilters();
  const data = useSnap(range, model);
  const [metric, setMetric] = useState<Metric>("visibility");
  const meta = METRIC_META[metric];
  const charted = useMemo(
    () =>
      [...data.companies]
        .sort((a, b) => {
          const sign = lowerIsBetter(metric) ? 1 : -1;
          return sign * (a.totals[metric] - b.totals[metric]);
        })
        .slice(0, 4),
    [data.companies, metric],
  );

  const { isNarrow, density, width, bodyHeight } = useWidgetFit();
  const showGrid = width >= 560 && bodyHeight >= 220;
  const gridRows = useVisibleCount(36, showGrid ? bodyHeight * 0.45 : 0, 3);

  return (
    <FitPanel
      className="h-full min-h-0"
      extra={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="widget-hide-xs">
            <ChartFilters modelId="board-landscape-model" rangeId="board-landscape-range" compact />
          </span>
          <div role="tablist" aria-label="Measure" className="flex rounded-lg bg-muted p-0.5 text-xs">
            {METRICS.map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={item === metric}
                onClick={() => setMetric(item)}
                className={cn(
                  "rounded-md px-2 py-1 transition-colors",
                  item === metric ? "bg-background font-medium shadow-sm" : "text-muted-foreground",
                )}
              >
                {METRIC_META[item].abbr ?? METRIC_META[item].short}
              </button>
            ))}
          </div>
        </div>
      }
    >
      <div
        className={cn(
          "grid min-h-0 flex-1 gap-2",
          showGrid && !isNarrow ? "grid-rows-[minmax(0,1fr)_minmax(0,0.9fr)] @min-[560px]/widget:grid-cols-2 @min-[560px]/widget:grid-rows-1" : "grid-rows-1",
        )}
      >
        <WidgetChartSlot className="rounded-lg border bg-card p-2">
          <TrendChart
            dates={data.dates}
            lower={lowerIsBetter(metric)}
            format={meta.format}
            series={charted.map((company) => ({
              name: company.name,
              color: companyColor(company.name),
              values: company.series[metric],
            }))}
          />
        </WidgetChartSlot>
        {showGrid ? (
          <div className="min-h-0 min-w-0 rounded-lg border bg-card p-1">
            <ModelGrid companies={data.companies} metric={metric} maxRows={Math.min(gridRows, density === "xs" ? 4 : 8)} />
          </div>
        ) : null}
      </div>
    </FitPanel>
  );
}

function VisibilityWidget() {
  const { model, range } = useDashFilters();
  const data = useSnap(range, model);
  const brand = data.companies.find((c) => c.isBrand);
  const rows = [...data.companies]
    .sort((a, b) => b.totals.visibility - a.totals.visibility);
  const n = useVisibleCount(36, 36, 3);

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/mentions" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Mentions
        </Link>
      }
    >
      <p className="mb-2 shrink-0 text-xs text-muted-foreground">
        Brand mentioned in {brand ? Math.round(brand.totals.visibility * 100) : 0}% of answers
      </p>
      <ul className="flex min-h-0 flex-1 flex-col gap-1.5">
        {rows.slice(0, n).map((company) => (
          <li key={company.name} className="flex items-center gap-2 text-sm">
            <Mark name={company.name} />
            <span className="min-w-0 flex-1 truncate">{company.name}</span>
            <span className="tabular-nums">{Math.round(company.totals.visibility * 100)}%</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function ShareWidget() {
  const { model, range } = useDashFilters();
  const data = useSnap(range, model);
  const rows = [...data.companies].sort((a, b) => b.totals.share - a.totals.share);
  const max = rows[0]?.totals.share ?? 1;
  const barCount = useVisibleCount(28, 120, 3);
  const { width, bodyHeight } = useWidgetFit();
  const showRing = width >= 480 && bodyHeight >= 200;
  const liveShare = useLive("mentions")?.share;
  const ring = useMemo(() => {
    const { entries } = liveShare ?? shareOfVoiceEntries(range, model);
    const brandEntry = entries.find((entry) => entry.isBrand);
    return { slices: shareSlices(entries), center: brandEntry ? `${Math.round(brandEntry.share * 100)}%` : "—" };
  }, [liveShare, model, range]);

  return (
    <FitPanel
      className="h-full"
      extra={<ChartFilters modelId="board-sov-model" rangeId="board-sov-range" compact />}
    >
      {showRing ? (
        <div className="grid h-full min-h-0 grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] gap-2">
          <WidgetChartSlot>
            <TrendChart
              dates={data.dates}
              format={(value) => `${Math.round(value * 100)}%`}
              series={rows.slice(0, 4).map((company) => ({
                name: company.name,
                color: companyColor(company.name),
                values: company.series.share,
              }))}
            />
          </WidgetChartSlot>
          <div className="min-h-0 min-w-0">
            <RingChart slices={ring.slices} center={ring.center} maxLegendRows={Math.max(2, barCount)} />
          </div>
        </div>
      ) : (
      <div className="flex h-full min-h-0 flex-col gap-2">
        <WidgetChartSlot>
          <TrendChart
            dates={data.dates}
            format={(value) => `${Math.round(value * 100)}%`}
            series={rows.slice(0, 4).map((company) => ({
              name: company.name,
              color: companyColor(company.name),
              values: company.series.share,
            }))}
          />
        </WidgetChartSlot>
        <div className="flex shrink-0 flex-col gap-1.5">
          {rows.slice(0, barCount).map((company) => (
            <div key={company.name} className="flex items-center gap-2 text-sm">
              <Mark name={company.name} />
              <span className="w-20 truncate">{company.name}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full"
                  style={{
                    width: `${(company.totals.share / max) * 100}%`,
                    background: companyColor(company.name),
                  }}
                />
              </div>
              <span className="w-10 text-right tabular-nums">{Math.round(company.totals.share * 100)}%</span>
            </div>
          ))}
        </div>
      </div>
      )}
    </FitPanel>
  );
}

function PromptVisibilityWidget() {
  const { model, range } = useDashFilters();
  const { isNarrow, bodyHeight } = useWidgetFit();
  const showBar = bodyHeight >= 190;
  const n = useVisibleCount(52, showBar ? 56 : 8, 2);
  const live = useLive("mentions");
  const sampleTotals = useMemo(() => visibilityTotals(range, promptVisibilityRows(range, model)), [model, range]);
  const totals = live?.totals ?? sampleTotals;

  return (
    <FitPanel className="h-full">
      {showBar ? <VisibilityBar totals={totals} className="mb-2 shrink-0" /> : null}
      <ul className="flex min-h-0 flex-1 flex-col gap-1.5">
        {(live?.prompts ?? PROMPTS).slice(0, n).map((prompt) => {
          const vis = promptVisibility(prompt, model);
          return (
            <li key={prompt.id} className="flex min-h-0 items-center gap-2 rounded-lg border border-border px-2 py-1.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium">{prompt.text}</p>
                <p className="text-xs text-muted-foreground">{Math.round(vis * 100)}% visibility</p>
              </div>
              {!isNarrow ? (
                <div className="h-8 w-16 shrink-0">
                  <Spark
                    data={prompt.series.map((value, i) => ({ date: String(i), value }))}
                    stroke="var(--chart-1)"
                    fill="var(--chart-1)"
                  />
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
    </FitPanel>
  );
}

function SovLeaderboardWidget() {
  const { model, range } = useDashFilters();
  const { isNarrow } = useWidgetFit();
  const data = useSnap(range, model);
  const rows = [...data.companies].sort((a, b) => b.totals.share - a.totals.share);
  const n = useVisibleCount(32, 28, 3);

  return (
    <FitPanel className="h-full">
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b text-left text-xs text-muted-foreground">
            <th className="w-8 py-1 font-medium">#</th>
            <th className="py-1 font-medium">Brand</th>
            <th className="w-14 py-1 text-right font-medium">SoV</th>
            {!isNarrow ? <th className="w-14 py-1 text-right font-medium">Vis</th> : null}
          </tr>
        </thead>
        <tbody>
          {rows.slice(0, n).map((company, index) => (
            <tr key={company.name} className="border-b border-border/60">
              <td className="py-1 tabular-nums text-muted-foreground">{index + 1}</td>
              <td className="truncate py-1">
                <span className="inline-flex max-w-full items-center gap-2">
                  <Mark name={company.name} />
                  <span className="truncate">{company.name}</span>
                </span>
              </td>
              <td className="py-1 text-right tabular-nums">{Math.round(company.totals.share * 100)}%</td>
              {!isNarrow ? (
                <td className="py-1 text-right tabular-nums">{Math.round(company.totals.visibility * 100)}%</td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </FitPanel>
  );
}

function SentimentWidget() {
  const { model, range } = useDashFilters();
  const { density, isNarrow } = useWidgetFit();
  const data = useSnap(range, model);
  const brand = data.companies.find((c) => c.isBrand);
  const live = useBoardData() !== null;
  const answers = useLive("answers")?.answers;
  const mentions = useLive("mentions");
  const hasScore = !live || mentions !== null;
  const score = Math.round((brand?.totals.sentiment ?? 0) * 100);
  // Live: counted from the founder's answers (board model filter applied). Sample: the sample split.
  const counts = answers ? countSentiments(answers.filter((a) => model === "all" || a.model === model)) : { positive: 248, neutral: 96, mixed: 71, negative: 40 };
  const total = Math.max(1, Object.values(counts).reduce((sum, n) => sum + n, 0));
  const pieR = density === "xs" ? { inner: 22, outer: 36 } : { inner: 32, outer: 50 };

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/answers" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Answers
        </Link>
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-2">
        <div className={cn("grid min-h-0 flex-1 gap-2", isNarrow ? "grid-cols-1" : "grid-cols-[minmax(0,100px)_1fr]")}>
          <div className="shrink-0">
            <p className={cn("font-bold tabular-nums", density === "xs" ? "text-2xl" : "text-4xl")}>{hasScore ? score : "—"}</p>
            <p className="text-xs text-muted-foreground">out of 100</p>
          </div>
          <WidgetChartSlot className="mx-auto w-full max-w-[160px]">
            <ChartContainer
              config={
                Object.fromEntries(
                  SIDES.map((side) => [side, { label: side, color: SENTIMENT_COLORS[side] }]),
                ) as ChartConfig
              }
              className="aspect-auto! h-full w-full min-h-0"
            >
              <PieChart>
                <ChartTooltip content={<ChartTooltipContent nameKey="side" />} />
                <Pie
                  data={SIDES.map((side) => ({ side, value: counts[side] }))}
                  dataKey="value"
                  nameKey="side"
                  innerRadius={pieR.inner}
                  outerRadius={pieR.outer}
                  strokeWidth={2}
                >
                  {SIDES.map((side) => (
                    <Cell key={side} fill={SENTIMENT_COLORS[side]} />
                  ))}
                </Pie>
              </PieChart>
            </ChartContainer>
          </WidgetChartSlot>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          {SIDES.map((side) => (
            <div key={side} className="flex items-center gap-2 text-xs">
              <span className="w-14 capitalize text-muted-foreground">{side}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-azure" style={{ width: `${(counts[side] / total) * 100}%` }} />
              </div>
              <span className="w-8 text-right tabular-nums">{counts[side]}</span>
            </div>
          ))}
        </div>
      </div>
    </FitPanel>
  );
}

function SentimentByModelWidget() {
  const { model, range } = useDashFilters();
  const data = useSnap(range, model);
  const rows = useVisibleCount(36, 24, 3);

  return (
    <FitPanel className="h-full">
      <div className="min-h-0 flex-1">
        <ModelGrid companies={data.companies} metric="sentiment" maxRows={rows} />
      </div>
      {model !== "all" ? (
        <p className="mt-1 shrink-0 text-xs text-muted-foreground">Board filter: {modelLabel(model)}</p>
      ) : null}
    </FitPanel>
  );
}

function ResponsesWidget() {
  const { model } = useDashFilters();
  const filtered = (useLive("answers")?.answers ?? ANSWERS).filter((answer) => model === "all" || answer.model === model);
  const n = useVisibleCount(88, 8, 2);

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/answers?tab=responses" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Responses
        </Link>
      }
    >
      <ul className="flex h-full min-h-0 flex-col gap-1.5">
        {filtered.slice(0, n).map((answer) => (
          <li key={answer.id} className="min-h-0 rounded-lg border border-border p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <EngineLabel model={answer.model} nameClassName="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground" />
              <span className="capitalize">{answer.sentiment}</span>
            </div>
            <p className="mt-1 line-clamp-2 font-medium">{answer.prompt}</p>
            <p className="mt-0.5 line-clamp-2 text-muted-foreground">{answer.text}</p>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function SentimentQuotesWidget() {
  const { model } = useDashFilters();
  const { isNarrow } = useWidgetFit();
  const answers = useLive("answers")?.answers ?? ANSWERS;
  const praise = answers.filter(
    (a) => a.sentiment === "positive" && (model === "all" || a.model === model),
  ).slice(0, 2);
  const criticism = answers.filter(
    (a) => a.sentiment === "negative" && (model === "all" || a.model === model),
  ).slice(0, 2);

  return (
    <FitPanel className="h-full">
      <div className={cn("grid h-full min-h-0 gap-2", isNarrow ? "grid-cols-1" : "@min-[480px]/widget:grid-cols-2")}>
        <div className="min-h-0">
          <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Praise</p>
          <ul className="flex flex-col gap-1.5">
            {praise.map((a) => (
              <li key={a.id} className="rounded-lg border border-border p-2 text-xs leading-relaxed">
                <EngineLabel model={a.model} nameClassName="font-medium" />
                <p className="line-clamp-3">“{a.text.slice(0, 140)}…”</p>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-h-0">
          <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Criticism</p>
          <ul className="flex flex-col gap-1.5">
            {criticism.map((a) => (
              <li key={a.id} className="rounded-lg border border-border p-2 text-xs leading-relaxed">
                <EngineLabel model={a.model} nameClassName="font-medium" />
                <p className="line-clamp-3">“{a.text.slice(0, 140)}…”</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </FitPanel>
  );
}

function CitationsWidget() {
  const live = useLive("sources");
  const domains = live?.domains ?? CITATION_DOMAINS;
  const citationTotal = live ? domains.reduce((sum, d) => sum + d.count, 0) : totalCitationCount();
  const n = useVisibleCount(28, 32, 3);

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/sources" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Sources
        </Link>
      }
    >
      <p className="mb-2 shrink-0 text-xs text-muted-foreground">{citationTotal.toLocaleString()} citations{live ? "" : " · sample"}</p>
      <ul className="flex min-h-0 flex-1 flex-col gap-1.5 text-sm">
        {domains.slice(0, n).map((row) => (
          <li key={row.domain} className="flex items-center justify-between gap-3">
            <span className="truncate">{row.domain}</span>
            <span className="tabular-nums text-muted-foreground">{row.count}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function CitationCategoriesWidget() {
  const { range } = useDashFilters();
  const { isNarrow } = useWidgetFit();
  const live = useLive("sources");
  const series = live?.categoryTrend ?? citationCategoryTrend(range);
  const keys = Object.keys(CITATION_CATEGORY_META) as CitationCategoryKey[];
  const config = Object.fromEntries(
    keys.map((key) => [key, { label: CITATION_CATEGORY_META[key].label, color: CITATION_CATEGORY_META[key].color }]),
  ) as ChartConfig;
  const chips = (live?.categories ?? CITATION_CATEGORIES).slice(0, isNarrow ? 2 : 4);

  return (
    <FitPanel className="h-full">
      <div className="mb-1 flex shrink-0 flex-wrap gap-2 text-xs text-muted-foreground">
        {chips.map((row) => (
          <span key={row.key}>
            {CITATION_CATEGORY_META[row.key].label} {Math.round(row.share * 100)}%
          </span>
        ))}
      </div>
      <WidgetChartSlot>
        <ChartContainer config={config} className="aspect-auto! h-full w-full min-h-0 min-w-0">
          <AreaChart data={series} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tickLine={false} axisLine={false} hide />
            <ChartTooltip content={<ChartTooltipContent />} />
            {keys.map((key) => (
              <Area
                key={key}
                type="monotone"
                dataKey={key}
                stackId="1"
                stroke={`var(--color-${key})`}
                fill={`var(--color-${key})`}
                fillOpacity={0.7}
              />
            ))}
          </AreaChart>
        </ChartContainer>
      </WidgetChartSlot>
    </FitPanel>
  );
}

function CitationPageTypesWidget() {
  const { range } = useDashFilters();
  const live = useLive("sources");
  const series: CitationPageTypeTrendPoint[] = live?.pageTypeTrend ?? citationPageTypeTrend(range);
  const keys = (live?.pageTypes ?? CITATION_PAGE_TYPES).map((p) => p.key);
  const config = Object.fromEntries(
    keys.map((key) => [key, { label: CITATION_PAGE_TYPE_META[key].label, color: CITATION_PAGE_TYPE_META[key].color }]),
  ) as ChartConfig;

  return (
    <FitPanel className="h-full">
      <WidgetChartSlot>
        <ChartContainer config={config} className="aspect-auto! h-full w-full min-h-0 min-w-0">
          <AreaChart data={series} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} />
            <XAxis dataKey="date" tickLine={false} axisLine={false} hide />
            <ChartTooltip content={<ChartTooltipContent />} />
            {keys.map((key) => (
              <Area
                key={key}
                type="monotone"
                dataKey={key}
                stackId="1"
                stroke={`var(--color-${key})`}
                fill={`var(--color-${key})`}
                fillOpacity={0.7}
              />
            ))}
          </AreaChart>
        </ChartContainer>
      </WidgetChartSlot>
    </FitPanel>
  );
}

function CitationUrlsWidget() {
  const n = useVisibleCount(28, 8, 3);
  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("sources")?.urls ?? CITATION_URLS).slice(0, n).map((row) => (
          <li key={row.url} className="flex items-center justify-between gap-3">
            <ExternalLink href={row.url} className="min-w-0 truncate font-mono text-xs hover:underline">
              <span title={row.url}>{row.url.replace(/^https?:\/\//, "")}</span>
            </ExternalLink>
            <span className="shrink-0 tabular-nums text-muted-foreground">{row.count}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function CitationChangesWidget() {
  const live = useLive("sources");
  const { newDomains, droppedDomains, newUrls } = live?.whatsChanged ?? CITATION_WHATS_CHANGED;
  const { isNarrow } = useWidgetFit();
  const n = useVisibleCount(28, 40, 2);

  return (
    <FitPanel className="h-full">
      <div className={cn("grid min-h-0 flex-1 gap-2", isNarrow ? "grid-cols-1" : "@min-[420px]/widget:grid-cols-2")}>
        <div className="min-h-0">
          <p className="mb-1 text-xs font-medium text-muted-foreground uppercase">New domains</p>
          <ul className="space-y-1 text-sm">
            {newDomains.slice(0, n).map((d) => (
              <li key={d.domain} className="flex justify-between gap-2">
                <span className="truncate">{d.domain}</span>
                <span className="tabular-nums text-muted-foreground">{d.count}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-h-0">
          <p className="mb-1 text-xs font-medium text-muted-foreground uppercase">Dropped</p>
          <ul className="space-y-1 text-sm">
            {droppedDomains.slice(0, n).map((d) => (
              <li key={d.domain} className="truncate text-muted-foreground">
                {d.domain}
              </li>
            ))}
          </ul>
        </div>
      </div>
      <p className="mt-1 shrink-0 text-xs text-muted-foreground">{newUrls.length} new pages{live ? "" : " · sample"}</p>
    </FitPanel>
  );
}

function ContentGapsWidget() {
  const n = useVisibleCount(64, 8, 2);
  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("sources")?.contentGaps ?? CITATION_CONTENT_GAPS).slice(0, n).map((gap) => (
          <li key={gap.id} className="rounded-lg border border-border p-2">
            <p className="truncate font-medium">{gap.value}</p>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">
              {gap.competitorCitationCount} competitor citations · {gap.uniqueCompetitors} brands
            </p>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function OpportunitiesWidget() {
  const n = useVisibleCount(56, 8, 2);
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/sources?tab=opportunities" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Opportunities
        </Link>
      }
    >
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("sources")?.opportunities ?? OPPORTUNITIES).items.slice(0, n).map((item) => (
          <li key={item.title} className="rounded-lg border border-border p-2">
            <p className="truncate font-medium">{item.title}</p>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.category}</p>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function CitationRedditWidget() {
  const n = useVisibleCount(52, 8, 3);
  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("sources")?.subreddits ?? CITATION_SUBREDDITS).slice(0, n).map((sub) => (
          <li key={sub.name} className="flex items-center justify-between gap-3 rounded-lg border border-border px-2 py-1.5">
            <div className="min-w-0">
              <p className="truncate font-medium">{sub.name}</p>
              <p className="text-xs text-muted-foreground">
                {sub.pages.length} threads · {sub.newPages} new
              </p>
            </div>
            <span className="tabular-nums text-muted-foreground">{sub.count}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function FanoutWidget() {
  const FANOUT_STATS = useLive("searches")?.stats ?? SAMPLE_FANOUT_STATS;
  const { density } = useWidgetFit();
  const n = useVisibleCount(28, 88, 2);

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/searches" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Searches
        </Link>
      }
    >
      <div className="mb-2 grid shrink-0 grid-cols-3 gap-1.5 text-center">
        <div className="rounded-lg border border-border p-1.5">
          <p className="text-[10px] text-muted-foreground">Runs</p>
          <p className={cn("font-bold tabular-nums", density === "xs" ? "text-base" : "text-xl")}>{FANOUT_STATS.totalRuns}</p>
        </div>
        <div className="rounded-lg border border-border p-1.5">
          <p className="text-[10px] text-muted-foreground">Fan-out</p>
          <p className={cn("font-bold tabular-nums", density === "xs" ? "text-base" : "text-xl")}>{FANOUT_STATS.fanoutRuns}</p>
        </div>
        <div className="rounded-lg border border-border p-1.5">
          <p className="text-[10px] text-muted-foreground">Avg q</p>
          <p className={cn("font-bold tabular-nums", density === "xs" ? "text-base" : "text-xl")}>{FANOUT_STATS.avgQueriesPerFanoutRun}</p>
        </div>
      </div>
      <ul className="flex min-h-0 flex-1 flex-col gap-1 text-sm">
        {FANOUT_STATS.byModel.slice(0, n).map((row) => (
          <li key={row.model} className="flex justify-between gap-3">
            <span className="truncate">{row.model}</span>
            <span className="tabular-nums text-muted-foreground">{row.fanoutRuns}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function FanoutPromptsWidget() {
  const n = useVisibleCount(40, 8, 3);
  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("searches")?.prompts ?? FANOUT).slice(0, n).map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-2 py-1.5">
            <span className="min-w-0 truncate">{row.text}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {row.queries}q · {row.avg} avg
            </span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function TopQueriesWidget() {
  const n = useVisibleCount(28, 8, 3);
  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("searches")?.topQueries ?? FANOUT_TOP_QUERIES).slice(0, n).map((row) => (
          <li key={row.query} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate">{row.query}</span>
            <span className="tabular-nums text-muted-foreground">{row.runs}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function QueryWordsWidget() {
  const { isNarrow } = useWidgetFit();
  const words = useLive("searches")?.wordChanges ?? FANOUT_WORD_CHANGES;
  const rising = words.added;
  const falling = words.dropped;
  const n = useVisibleCount(28, 36, 2);

  return (
    <FitPanel className="h-full">
      <div className={cn("grid h-full min-h-0 gap-2", isNarrow ? "grid-cols-1" : "@min-[420px]/widget:grid-cols-2")}>
        <div className="min-h-0">
          <p className="mb-1 text-xs font-medium text-muted-foreground uppercase">Rising</p>
          <ul className="space-y-1 text-sm">
            {rising.slice(0, n).map((w) => (
              <li key={w.word} className="flex justify-between gap-2">
                <span className="truncate">{w.word}</span>
                <span className="tabular-nums text-emerald-700">{w.count}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-h-0">
          <p className="mb-1 text-xs font-medium text-muted-foreground uppercase">Falling</p>
          <ul className="space-y-1 text-sm">
            {falling.slice(0, n).map((w) => (
              <li key={w.word} className="flex justify-between gap-2">
                <span className="truncate">{w.word}</span>
                <span className="tabular-nums text-rose-700">{w.count}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </FitPanel>
  );
}

function SeoWidget() {
  const { density, isShort } = useWidgetFit();
  const hideAxis = density === "xs" || isShort;
  const live = useLive("seo");
  const SEO_SUMMARY = live?.summary ?? SAMPLE_SEO_SUMMARY;

  return (
    <FitPanel
      className="h-full"
      extra={
        <span className="widget-hide-xs">
          <ChartFilters modelId="board-seo-model" rangeId="board-seo-range" compact />
        </span>
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-1">
        <div className={cn("flex shrink-0 flex-wrap gap-x-3 gap-y-1", density === "xs" ? "text-xs" : "text-sm")}>
          <span>
            <b className="tabular-nums">{SEO_SUMMARY.clicks.toLocaleString()}</b> clicks
          </span>
          <span className="widget-hide-narrow">
            <b className="tabular-nums">{SEO_SUMMARY.impressions.toLocaleString()}</b> impr.
          </span>
          <span>
            CTR <b className="tabular-nums">{(SEO_SUMMARY.ctr * 100).toFixed(1)}%</b>
          </span>
        </div>
        <WidgetChartSlot>
          <ChartContainer config={seoChartConfig} className="aspect-auto! h-full w-full min-h-0 min-w-0">
            <AreaChart data={live?.traffic ?? SEO_TRAFFIC_SERIES} margin={{ top: 4, right: 4, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="date" tickLine={false} axisLine={false} hide={hideAxis} />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Area
                type="monotone"
                dataKey="impressions"
                stroke="var(--color-impressions)"
                fill="var(--color-impressions)"
                fillOpacity={0.12}
              />
              <Area
                type="monotone"
                dataKey="clicks"
                stroke="var(--color-clicks)"
                fill="var(--color-clicks)"
                fillOpacity={0.25}
              />
            </AreaChart>
          </ChartContainer>
        </WidgetChartSlot>
        <Link href="/dashboard/seo" className="widget-hide-short shrink-0 text-xs text-primary hover:underline">
          Open SEO
        </Link>
      </div>
    </FitPanel>
  );
}

function SeoDevicesWidget() {
  const { density, isNarrow } = useWidgetFit();
  const yWidth = density === "xs" || isNarrow ? 52 : 70;

  return (
    <FitPanel className="h-full">
      <WidgetChartSlot>
        <ChartContainer config={deviceConfig} className="aspect-auto! h-full w-full min-h-0 min-w-0">
          <BarChart data={useLive("seo")?.devices ?? SEO_DEVICES} layout="vertical" margin={{ left: 4, right: 8 }}>
            <CartesianGrid horizontal={false} />
            <XAxis type="number" hide />
            <YAxis type="category" dataKey="device" width={yWidth} tickLine={false} axisLine={false} />
            <ChartTooltip content={<ChartTooltipContent />} />
            <Bar dataKey="clicks" fill="var(--color-clicks)" radius={4} />
          </BarChart>
        </ChartContainer>
      </WidgetChartSlot>
    </FitPanel>
  );
}

function SeoCountriesWidget() {
  const n = useVisibleCount(28, 8, 3);
  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("seo")?.countries ?? SEO_COUNTRIES).slice(0, n).map((row) => (
          <li key={row.country} className="flex items-center justify-between gap-3">
            <span className="truncate">{row.country}</span>
            <span className="tabular-nums text-muted-foreground">{row.clicks.toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function KeywordsWidget() {
  const n = useVisibleCount(28, 8, 3);
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/seo?tab=keywords" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Keywords
        </Link>
      }
    >
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("seo")?.keywords ?? SEO_KEYWORDS).slice(0, n).map((row) => (
          <li key={row.keyword} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate">{row.keyword}</span>
            <span className="tabular-nums text-muted-foreground">#{row.position.toFixed(1)}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function PagesWidget() {
  const n = useVisibleCount(28, 8, 3);
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/seo?tab=pages" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Pages
        </Link>
      }
    >
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("seo")?.pages ?? SEO_PAGES).slice(0, n).map((row) => (
          <li key={row.path} className="flex items-center justify-between gap-3">
            <span className="min-w-0 truncate font-mono text-xs">{row.path}</span>
            <span className="tabular-nums text-muted-foreground">{row.clicks.toLocaleString()}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function TechnicalWidget() {
  const n = useVisibleCount(56, 8, 2);
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/seo?tab=technical" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Technical
        </Link>
      }
    >
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("seo")?.technical ?? SEO_TECHNICAL).slice(0, n).map((row) => (
          <li key={row.id} className="rounded-lg border border-border p-2">
            <p className="truncate font-medium">{row.title}</p>
            <p className="mt-0.5 line-clamp-2 text-xs capitalize text-muted-foreground">{row.severity}</p>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function BacklinksWidget() {
  const n = useVisibleCount(28, 36, 3);
  const live = useLive("seo");
  const SEO_SUMMARY = live?.summary ?? SAMPLE_SEO_SUMMARY;
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/seo?tab=backlinks" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Backlinks
        </Link>
      }
    >
      <p className="mb-2 shrink-0 text-xs text-muted-foreground">
        {SEO_SUMMARY.referringDomains} domains · {SEO_SUMMARY.backlinks.toLocaleString()} links
      </p>
      <ul className="flex min-h-0 flex-1 flex-col gap-1.5 text-sm">
        {(live?.backlinks ?? SEO_BACKLINKS).slice(0, n).map((row) => (
          <li key={row.domain} className="flex items-center justify-between gap-3">
            <span className="truncate">{row.domain}</span>
            <span className="tabular-nums text-muted-foreground">{row.links}</span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function CrossWidget() {
  const n = useVisibleCount(64, 8, 2);
  return (
    <FitPanel className="h-full">
      <div className="flex h-full min-h-0 flex-col gap-1.5">
        {(useLive("seo")?.crossChannel ?? CROSS_CHANNEL).slice(0, n).map((item) => (
          <div key={item.title} className="rounded-lg border border-border p-2">
            <h3 className="truncate text-sm font-semibold">{item.title}</h3>
            <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{item.detail}</p>
          </div>
        ))}
      </div>
    </FitPanel>
  );
}

function EmergingWidget() {
  const items = [
    "New fan-out terms rising: “barrier repair”, “fragrance free vitamin c”.",
    "New citation domains this period: dermreview.example, allure.com roundups.",
    "Competitor Halo gained +4pt visibility on comparison prompts.",
    "High-impression SEO page /guides/dark-spots still under-cited in AI answers.",
  ];
  const n = useVisibleCount(40, 8, 3);

  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {items.slice(0, n).map((text) => (
          <li key={text} className="line-clamp-2">
            {text}
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

function KpiLink({
  href,
  label,
  value,
  hint,
  detail,
  compact = false,
}: {
  href: string;
  label: string;
  value: string;
  hint: string;
  detail: string;
  compact?: boolean;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "min-w-0 rounded-xl border border-border bg-card shadow-none transition-shadow hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
        compact ? "p-2" : "p-3",
      )}
      title={hint}
    >
      <p className={cn("truncate font-semibold text-muted-foreground", compact ? "text-[10px]" : "text-xs")}>
        {label}
      </p>
      <p className={cn("mt-1 font-bold tracking-tight tabular-nums", compact ? "text-lg" : "text-2xl")}>{value}</p>
      <p className={cn("mt-1 truncate text-muted-foreground", compact ? "text-[10px]" : "text-xs")}>{detail}</p>
    </Link>
  );
}
