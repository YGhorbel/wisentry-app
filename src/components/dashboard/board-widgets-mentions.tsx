"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import {
  METRIC_META,
  METRICS,
  PROMPTS,
  companyColor,
  lowerIsBetter,
  promptVisibility,
  type Metric,
} from "@/lib/dashboard/data";
import { shareOfVoiceEntries, shareSlices } from "@/lib/dashboard/share-of-voice";
import { promptVisibilityRows, visibilityTotals } from "@/lib/dashboard/visibility";
import { cn } from "@/lib/utils";
import { useLive } from "./board-data";
import { FitPanel, useSnap } from "./board-widgets-shared";
import { ChartFilters, Mark, ModelGrid, Spark, TrendChart } from "./chrome";
import { RingChart } from "./ring-chart";
import { useDashFilters } from "./shell";
import { VisibilityBar } from "./visibility-bar";
import { WidgetChartSlot, useVisibleCount, useWidgetFit } from "./widget-fit";

export function LandscapeWidget() {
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
          <div role="tablist" aria-label="Measure" className="flex rounded-lg bg-(--app-sidebar) p-0.5 text-xs">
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
              isBrand: company.isBrand,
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

export function VisibilityWidget() {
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
        <Link href="/dashboard/mentions" className="widget-hide-narrow text-xs text-(--app-link) hover:underline">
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

export function ShareWidget() {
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
                isBrand: company.isBrand,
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
              isBrand: company.isBrand,
            }))}
          />
        </WidgetChartSlot>
        <div className="flex shrink-0 flex-col gap-1.5">
          {rows.slice(0, barCount).map((company) => (
            <div key={company.name} className="flex items-center gap-2 text-sm">
              <Mark name={company.name} />
              <span className="w-20 truncate">{company.name}</span>
              <div className="h-2 flex-1 overflow-hidden rounded-full bg-(--app-sidebar)">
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

export function PromptVisibilityWidget() {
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

export function SovLeaderboardWidget() {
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
