"use client";

import Link from "next/link";
import { Area, AreaChart, CartesianGrid, XAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import {
  CITATION_CATEGORIES,
  CITATION_CATEGORY_META,
  CITATION_CONTENT_GAPS,
  CITATION_DOMAINS,
  CITATION_PAGE_TYPES,
  CITATION_PAGE_TYPE_META,
  CITATION_SUBREDDITS,
  CITATION_URLS,
  CITATION_WHATS_CHANGED,
  OPPORTUNITIES,
  citationCategoryTrend,
  citationPageTypeTrend,
  totalCitationCount,
  type CitationCategoryKey,
} from "@/lib/dashboard/content";
import type { CitationPageTypeTrendPoint } from "@/lib/dashboard/source/types";
import { cn } from "@/lib/utils";
import { useLive } from "./board-data";
import { FitPanel } from "./board-widgets-shared";
import { ExternalLink } from "./engine-answer";
import { useDashFilters } from "./shell";
import { WidgetChartSlot, useVisibleCount, useWidgetFit } from "./widget-fit";

export function CitationsWidget() {
  const live = useLive("sources");
  const domains = live?.domains ?? CITATION_DOMAINS;
  const citationTotal = live ? domains.reduce((sum, d) => sum + d.count, 0) : totalCitationCount();
  const n = useVisibleCount(28, 32, 3);

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/sources" className="widget-hide-narrow text-xs text-(--app-link) hover:underline">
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

export function CitationCategoriesWidget() {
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

export function CitationPageTypesWidget() {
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

export function CitationUrlsWidget() {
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

export function CitationChangesWidget() {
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

export function ContentGapsWidget() {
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

export function OpportunitiesWidget() {
  const n = useVisibleCount(56, 8, 2);
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/sources?tab=opportunities" className="widget-hide-narrow text-xs text-(--app-link) hover:underline">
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

export function CitationRedditWidget() {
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
