"use client";

import { ArrowDownRightIcon, ArrowUpRightIcon } from "lucide-react";
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Badge } from "@/components/shadcn/badge";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/shadcn/table";
import {
  CROSS_CHANNEL,
  SEO_BACKLINKS,
  SEO_COUNTRIES,
  SEO_DEVICES,
  SEO_KEYWORDS,
  SEO_PAGES,
  SEO_SUMMARY,
  SEO_TECHNICAL,
  SEO_TRAFFIC_SERIES,
} from "@/lib/dashboard/seo-data";
import { axisNumber, yAxisWidth } from "@/lib/dashboard/axis";
import type { AiAccessView, SeoView, Sourced } from "@/lib/dashboard/source/types";
import { cn } from "@/lib/utils";
import { Panel } from "./chrome";
import { AiAccessTab } from "./ai-access-tab";
import { SectionFrame } from "./section-frame";
import { SourcedState } from "./sourced-state";

const trafficConfig = {
  clicks: { label: "Clicks", color: "var(--chart-1)" },
  impressions: { label: "Impressions", color: "var(--chart-2)" },
} satisfies ChartConfig;

/** Built-in sample, used when no loaded view is passed (and by tests that render a tab alone). */
const SAMPLE_VIEW: SeoView = {
  summary: SEO_SUMMARY,
  traffic: SEO_TRAFFIC_SERIES,
  keywords: SEO_KEYWORDS,
  pages: SEO_PAGES,
  technical: SEO_TECHNICAL,
  backlinks: SEO_BACKLINKS,
  devices: SEO_DEVICES,
  countries: SEO_COUNTRIES,
  crossChannel: CROSS_CHANNEL,
};

function pointText(p: SeoView["traffic"][number]) {
  return `${p.date}: ${p.clicks.toLocaleString()} clicks, ${p.impressions.toLocaleString()} impressions`;
}

const deviceConfig = {
  clicks: { label: "Clicks", color: "var(--chart-1)" },
} satisfies ChartConfig;

function Delta({ value, invert = false }: { value: number; invert?: boolean }) {
  const up = invert ? value < 0 : value > 0;
  const Icon = up ? ArrowUpRightIcon : ArrowDownRightIcon;
  const label =
    Math.abs(value) >= 1
      ? value.toLocaleString(undefined, { maximumFractionDigits: 1 })
      : `${(value * 100).toFixed(Math.abs(value) < 0.01 ? 1 : 0)}%`;
  return (
    <span className={cn("inline-flex items-center text-xs font-medium", up ? "text-emerald-700" : "text-rose-700")}>
      <Icon className="size-3.5" />
      {label}
    </span>
  );
}

export function PerformanceTab({ view = SAMPLE_VIEW }: { view?: SeoView } = {}) {
  const { summary: SEO_SUMMARY, traffic: SEO_TRAFFIC_SERIES, devices: SEO_DEVICES, countries: SEO_COUNTRIES } = view;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {[
          { label: "Organic clicks", value: SEO_SUMMARY.clicks.toLocaleString(), delta: SEO_SUMMARY.clicksChange },
          { label: "Impressions", value: SEO_SUMMARY.impressions.toLocaleString(), delta: SEO_SUMMARY.impressionsChange },
          { label: "Average CTR", value: `${(SEO_SUMMARY.ctr * 100).toFixed(1)}%`, delta: SEO_SUMMARY.ctrChange },
          {
            label: "Average position",
            value: SEO_SUMMARY.avgPosition.toFixed(1),
            delta: SEO_SUMMARY.avgPositionChange,
            invert: true,
          },
        ].map((kpi) => (
          <Panel key={kpi.label}>
            <p className="text-xs text-muted-foreground">{kpi.label}</p>
            <div className="mt-1 flex items-baseline gap-2">
              <p className="text-2xl font-bold tabular-nums">{kpi.value}</p>
              <Delta value={kpi.delta} invert={kpi.invert} />
            </div>
          </Panel>
        ))}
      </div>
      <Panel title="Clicks & impressions">
        <p data-testid="traffic-chart-text" className="sr-only">
          Clicks and impressions over time. First point, {pointText(SEO_TRAFFIC_SERIES[0])}. Last point,{" "}
          {pointText(SEO_TRAFFIC_SERIES[SEO_TRAFFIC_SERIES.length - 1])}.
        </p>
        <div className="h-[280px] min-w-0">
          <ChartContainer config={trafficConfig} className="aspect-auto h-full w-full">
            <AreaChart data={SEO_TRAFFIC_SERIES} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="date" tickLine={false} axisLine={false} />
              <YAxis
                tickLine={false}
                axisLine={false}
                tickFormatter={axisNumber}
                width={yAxisWidth(SEO_TRAFFIC_SERIES.flatMap((p) => [p.clicks, p.impressions]))}
              />
              <ChartTooltip content={<ChartTooltipContent />} />
              <Area
                type="monotone"
                dataKey="impressions"
                stroke="var(--color-impressions)"
                fill="var(--color-impressions)"
                fillOpacity={0.15}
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
        </div>
      </Panel>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="By device">
          <p data-testid="device-chart-text" className="sr-only">
            Clicks by device: {SEO_DEVICES.map((d) => `${d.device} ${d.clicks.toLocaleString()}`).join(", ")}.
          </p>
          <div className="h-[220px]">
            <ChartContainer config={deviceConfig} className="aspect-auto h-full w-full">
              <BarChart data={SEO_DEVICES} layout="vertical" margin={{ left: 8, right: 8 }}>
                <CartesianGrid horizontal={false} />
                <XAxis type="number" hide />
                <YAxis type="category" dataKey="device" width={70} tickLine={false} axisLine={false} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="clicks" fill="var(--color-clicks)" radius={4} />
              </BarChart>
            </ChartContainer>
          </div>
        </Panel>
        <Panel title="By country">
          <ul className="flex flex-col gap-2 text-sm">
            {SEO_COUNTRIES.map((row) => (
              <li key={row.country} className="flex items-center justify-between gap-3">
                <span>{row.country}</span>
                <span className="tabular-nums text-muted-foreground">{row.clicks.toLocaleString()} clicks</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </>
  );
}

function KeywordsTab({ view }: { view: SeoView }) {
  const SEO_KEYWORDS = view.keywords;
  return (
    <Panel title="Tracked keywords">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Keyword</TableHead>
            <TableHead className="text-right">Pos.</TableHead>
            <TableHead className="text-right">Δ</TableHead>
            <TableHead className="text-right">Volume</TableHead>
            <TableHead>Intent</TableHead>
            <TableHead>URL</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {SEO_KEYWORDS.map((row) => (
            <TableRow key={row.keyword}>
              <TableCell className="font-medium">{row.keyword}</TableCell>
              <TableCell className="text-right tabular-nums">{row.position.toFixed(1)}</TableCell>
              <TableCell className="text-right">
                <Delta value={-row.change} invert />
              </TableCell>
              <TableCell className="text-right tabular-nums">{row.volume.toLocaleString()}</TableCell>
              <TableCell>
                <Badge variant="secondary">{row.intent}</Badge>
              </TableCell>
              <TableCell className="font-mono text-xs text-muted-foreground">{row.url}</TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

function PagesTab({ view }: { view: SeoView }) {
  const SEO_PAGES = view.pages;
  return (
    <Panel title="Landing pages">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Page</TableHead>
            <TableHead className="text-right">Clicks</TableHead>
            <TableHead className="text-right">Impr.</TableHead>
            <TableHead className="text-right">CTR</TableHead>
            <TableHead className="text-right">Pos.</TableHead>
            <TableHead className="text-right">Traffic Δ</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {SEO_PAGES.map((row) => (
            <TableRow key={row.path}>
              <TableCell className="font-mono text-xs">{row.path}</TableCell>
              <TableCell className="text-right tabular-nums">{row.clicks.toLocaleString()}</TableCell>
              <TableCell className="text-right tabular-nums">{row.impressions.toLocaleString()}</TableCell>
              <TableCell className="text-right tabular-nums">{(row.ctr * 100).toFixed(1)}%</TableCell>
              <TableCell className="text-right tabular-nums">{row.position.toFixed(1)}</TableCell>
              <TableCell className="text-right">
                <Delta value={row.change} />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </Panel>
  );
}

function TechnicalTab({ view }: { view: SeoView }) {
  const SEO_TECHNICAL = view.technical;
  const tone = {
    high: "destructive" as const,
    medium: "secondary" as const,
    low: "outline" as const,
  };
  return (
    <div className="flex flex-col gap-3">
      {SEO_TECHNICAL.map((issue) => (
        <Panel key={issue.id}>
          <div className="flex flex-wrap items-start gap-2">
            <Badge variant={tone[issue.severity]}>{issue.severity}</Badge>
            <div className="min-w-0 flex-1 flex flex-col gap-1">
              <h3 className="text-sm font-semibold">{issue.title}</h3>
              <p className="text-sm text-muted-foreground">{issue.detail}</p>
              <p className="text-sm">
                <span className="font-medium">Next: </span>
                {issue.action}
              </p>
            </div>
          </div>
        </Panel>
      ))}
    </div>
  );
}

function BacklinksTab({ view }: { view: SeoView }) {
  const { summary: SEO_SUMMARY, backlinks: SEO_BACKLINKS } = view;
  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Panel>
          <p className="text-xs text-muted-foreground">Referring domains</p>
          <p className="text-2xl font-bold tabular-nums">{SEO_SUMMARY.referringDomains}</p>
          <Delta value={SEO_SUMMARY.referringDomainsChange} />
        </Panel>
        <Panel>
          <p className="text-xs text-muted-foreground">Backlinks</p>
          <p className="text-2xl font-bold tabular-nums">{SEO_SUMMARY.backlinks.toLocaleString()}</p>
        </Panel>
        <Panel>
          <p className="text-xs text-muted-foreground">Gained</p>
          <p className="text-2xl font-bold tabular-nums text-emerald-700">+{SEO_SUMMARY.backlinksGained}</p>
        </Panel>
        <Panel>
          <p className="text-xs text-muted-foreground">Lost</p>
          <p className="text-2xl font-bold tabular-nums text-rose-700">−{SEO_SUMMARY.backlinksLost}</p>
        </Panel>
      </div>
      <Panel title="Top referring domains">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Domain</TableHead>
              <TableHead className="text-right">Links</TableHead>
              <TableHead>First seen</TableHead>
              <TableHead>Type</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {SEO_BACKLINKS.map((row) => (
              <TableRow key={row.domain}>
                <TableCell className="font-medium">{row.domain}</TableCell>
                <TableCell className="text-right tabular-nums">{row.links}</TableCell>
                <TableCell className="text-muted-foreground">{row.firstSeen}</TableCell>
                <TableCell>
                  <Badge variant="outline">{row.type}</Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="mt-3 text-xs text-muted-foreground">
          No third-party authority score is shown — connect a backlink provider before displaying DA/DR-style metrics.
        </p>
      </Panel>
    </>
  );
}

/** `seo` and `aiAccess` come from the server load. Without them the tabs show their built-in sample. */
export function SeoSection({ aiAccess, seo }: { aiAccess?: Sourced<AiAccessView>; seo?: Sourced<SeoView> } = {}) {
  const wrap = (render: (view: SeoView) => import("react").ReactNode) =>
    seo ? <SourcedState value={seo}>{render}</SourcedState> : render(SAMPLE_VIEW);
  return (
    <SectionFrame section="seo" showFilterBar={false}>
      {({ tab }) => {
        if (tab === "keywords") return wrap((v) => <KeywordsTab view={v} />);
        if (tab === "pages") return wrap((v) => <PagesTab view={v} />);
        if (tab === "technical") return wrap((v) => <TechnicalTab view={v} />);
        if (tab === "ai-access") return aiAccess ? <AiAccessTab value={aiAccess} /> : <AiAccessTab />;
        if (tab === "backlinks") return wrap((v) => <BacklinksTab view={v} />);
        return wrap((v) => <PerformanceTab view={v} />);
      }}
    </SectionFrame>
  );
}
