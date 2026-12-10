"use client";

import Link from "next/link";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import {
  SEO_BACKLINKS,
  SEO_COUNTRIES,
  SEO_DEVICES,
  SEO_KEYWORDS,
  SEO_PAGES,
  SEO_SUMMARY as SAMPLE_SEO_SUMMARY,
  SEO_TECHNICAL,
  SEO_TRAFFIC_SERIES,
} from "@/lib/dashboard/seo-data";
import { cn } from "@/lib/utils";
import { useLive } from "./board-data";
import { FitPanel } from "./board-widgets-shared";
import { ChartFilters } from "./chrome";
import { WidgetChartSlot, useVisibleCount, useWidgetFit } from "./widget-fit";

const seoChartConfig = {
  clicks: { label: "Clicks", color: "var(--chart-1)" },
  impressions: { label: "Impressions", color: "var(--chart-2)" },
} satisfies ChartConfig;

const deviceConfig = {
  clicks: { label: "Clicks", color: "var(--chart-1)" },
} satisfies ChartConfig;

export function SeoWidget() {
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
        <Link href="/dashboard/seo" className="widget-hide-short shrink-0 text-xs text-(--app-link) hover:underline">
          Open SEO
        </Link>
      </div>
    </FitPanel>
  );
}

export function SeoDevicesWidget() {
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

export function SeoCountriesWidget() {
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

export function KeywordsWidget() {
  const n = useVisibleCount(28, 8, 3);
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/seo?tab=keywords" className="widget-hide-narrow text-xs text-(--app-link) hover:underline">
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

export function PagesWidget() {
  const n = useVisibleCount(28, 8, 3);
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/seo?tab=pages" className="widget-hide-narrow text-xs text-(--app-link) hover:underline">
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

export function TechnicalWidget() {
  const n = useVisibleCount(56, 8, 2);
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/seo?tab=technical" className="widget-hide-narrow text-xs text-(--app-link) hover:underline">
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

export function BacklinksWidget() {
  const n = useVisibleCount(28, 36, 3);
  const live = useLive("seo");
  const SEO_SUMMARY = live?.summary ?? SAMPLE_SEO_SUMMARY;
  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/seo?tab=backlinks" className="widget-hide-narrow text-xs text-(--app-link) hover:underline">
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
