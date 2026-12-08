"use client";

import { IconArrowDown, IconArrowDownRight, IconArrowUp, IconArrowUpRight, IconInfoCircle } from "@tabler/icons-react";
import { Clock, Search } from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { Area, AreaChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/shadcn/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "@/components/shadcn/chart";
import { Input } from "@/components/shadcn/input";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/shadcn/select";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";
import {
  GRADE_STYLES,
  METRIC_META,
  MODELS,
  RANGES,
  brandRank,
  companyColor,
  formatShortDate,
  lowerIsBetter,
  modelLabel,
  type LandscapeCompany,
  type Metric,
  type ModelFilter,
  type RangeDays,
} from "@/lib/dashboard/data";
import { cn } from "@/lib/utils";
import { useOptionalWidgetFit } from "./widget-fit";
import { useDashFilters } from "./shell";

const MODEL_ITEMS = [
  { value: "all", label: "All models" },
  ...MODELS.map((item) => ({ value: item.id, label: item.label })),
] as const;

const RANGE_ITEMS = RANGES.map((item) => ({
  value: String(item.days),
  label: item.label,
}));

export function PageHeader({
  title,
  subtitle,
  info,
  children,
}: {
  title: string;
  subtitle: string;
  info?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-0">
      <div className="mb-4">
        <h1 className="flex items-center gap-2 text-3xl font-bold">
          {title}
          {info ? (
            <Tooltip>
              <TooltipTrigger
                render={<IconInfoCircle className="h-5 w-5 cursor-help text-muted-foreground" aria-label={`About ${title}`} />}
              />
              <TooltipContent className="max-w-xs text-sm font-normal">{info}</TooltipContent>
            </Tooltip>
          ) : null}
        </h1>
        <p className="mt-1 text-muted-foreground">{subtitle}</p>
      </div>
      {children ? <div className="pt-2 pb-4">{children}</div> : null}
    </div>
  );
}

export function ChartFilters({
  modelId = "dash-model",
  rangeId = "dash-range",
  compact = false,
}: {
  modelId?: string;
  rangeId?: string;
  compact?: boolean;
}) {
  const { model, range, setModel, setRange } = useDashFilters();
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Select
        items={[...MODEL_ITEMS]}
        value={model}
        onValueChange={(next) => {
          if (next) setModel(next as ModelFilter);
        }}
      >
        <SelectTrigger
          id={modelId}
          aria-label="Model"
          className={cn("bg-background font-normal shadow-xs", compact ? "min-w-28" : "min-w-40")}
          size="sm"
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent
          align="start"
          alignItemWithTrigger={false}
          className="w-(--anchor-width) min-w-(--anchor-width)"
        >
          <SelectGroup>
            {MODEL_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
      <Select
        items={RANGE_ITEMS}
        value={String(range)}
        onValueChange={(next) => {
          if (next === "7" || next === "30" || next === "90") setRange(Number(next) as RangeDays);
        }}
      >
        <SelectTrigger
          id={rangeId}
          aria-label="Period"
          className={cn("bg-background font-normal shadow-xs", compact ? "min-w-28" : "min-w-32")}
          size="sm"
        >
          <Clock className="text-muted-foreground" />
          <SelectValue />
        </SelectTrigger>
        <SelectContent
          align="start"
          alignItemWithTrigger={false}
          className="w-(--anchor-width) min-w-(--anchor-width)"
        >
          <SelectGroup>
            {RANGE_ITEMS.map((item) => (
              <SelectItem key={item.value} value={item.value}>
                {item.label}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </div>
  );
}

export function FilterBar({
  search,
  onSearch,
  placeholder,
}: {
  search?: string;
  onSearch?: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <ChartFilters />
      {onSearch ? (
        <div className="relative min-w-40 flex-1 md:max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search ?? ""}
            onChange={(e) => onSearch(e.target.value)}
            placeholder={placeholder ?? "Search"}
            className="bg-background pl-8 shadow-xs"
            aria-label={placeholder ?? "Search"}
          />
        </div>
      ) : null}
    </div>
  );
}

export function Panel({
  title,
  extra,
  children,
  className,
  compact,
}: {
  title?: string;
  extra?: ReactNode;
  children: ReactNode;
  className?: string;
  /** Tighter chrome for My Board widgets — no inner scroll */
  compact?: boolean;
}) {
  return (
    <Card
      className={cn(
        "flex h-full min-h-0 flex-col gap-0 overflow-hidden border-slate-200 bg-slate-50/70 py-0 shadow-none",
        className,
      )}
    >
      {(title || extra) && (
        <CardHeader
          className={cn(
            "flex shrink-0 flex-row flex-wrap items-center justify-between gap-2 pb-0",
            compact ? (title ? "px-3 pt-2.5" : "px-2 pt-1.5") : "gap-4 px-5 pt-4",
          )}
        >
          {title ? (
            <CardTitle className={cn("min-w-0 truncate", compact ? "text-sm" : "text-base")}>{title}</CardTitle>
          ) : null}
          {extra ? <div className={cn("min-w-0", title ? "shrink" : "ml-auto shrink")}>{extra}</div> : null}
        </CardHeader>
      )}
      <CardContent
        className={cn(
          "flex min-h-0 flex-1 flex-col",
          compact ? "overflow-hidden p-2" : "overflow-auto p-4",
        )}
      >
        {children}
      </CardContent>
    </Card>
  );
}

export function Mark({ name }: { name: string }) {
  return (
    <span
      className="grid size-5 shrink-0 place-items-center rounded text-[10px] font-semibold text-white"
      style={{ background: companyColor(name) }}
    >
      {name.slice(0, 1)}
    </span>
  );
}

export function Spark({ data, stroke, fill }: { data: { date: string; value: number }[]; stroke: string; fill: string }) {
  const chartConfig = {
    value: { label: "Value", color: stroke },
  } satisfies ChartConfig;

  return (
    <ChartContainer
      config={chartConfig}
      className="aspect-auto! h-full max-h-full w-full min-h-0 min-w-0 justify-stretch"
      initialDimension={{ width: 160, height: 64 }}
    >
      <AreaChart accessibilityLayer data={data} margin={{ top: 6, right: 0, bottom: 0, left: 0 }}>
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <ChartTooltip
          cursor={{ stroke, strokeOpacity: 0.4 }}
          content={
            <ChartTooltipContent
              hideIndicator
              labelFormatter={(_, payload) => {
                const date = payload?.[0]?.payload?.date;
                return date ? formatShortDate(String(date)) : null;
              }}
            />
          }
        />
        <Area
          dataKey="value"
          type="monotone"
          stroke="var(--color-value)"
          strokeWidth={2}
          fill={fill}
          fillOpacity={0.7}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

export function TrendChart({
  dates,
  series,
  format,
  lower,
}: {
  dates: string[];
  /** `isBrand` marks the current brand (the live brand, or Lumen in the sample); its line is drawn thicker. */
  series: { name: string; color: string; values: number[]; isBrand?: boolean }[];
  format: (value: number) => string;
  lower?: boolean;
}) {
  const fit = useOptionalWidgetFit();
  const hideTicks = fit?.density === "xs" || fit?.isShort;
  const data = dates.map((date, i) => {
    const row: Record<string, string | number> = { date };
    for (const item of series) row[item.name] = item.values[i];
    return row;
  });
  const chartConfig = Object.fromEntries(
    series.map((item) => [item.name, { label: item.name, color: item.color }]),
  ) satisfies ChartConfig;

  return (
    <ChartContainer config={chartConfig} className="aspect-auto! h-full w-full min-h-0 min-w-0 justify-stretch">
      <LineChart
        accessibilityLayer
        data={data}
        margin={{ top: 8, right: 8, left: 0, bottom: hideTicks ? 0 : 4 }}
      >
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={formatShortDate}
          tickLine={false}
          axisLine={false}
          minTickGap={hideTicks ? 48 : 28}
          tickMargin={8}
          hide={hideTicks}
        />
        <YAxis hide reversed={lower} domain={["auto", "auto"]} />
        <ChartTooltip
          content={
            <ChartTooltipContent
              labelFormatter={(_, payload) => {
                const date = payload?.[0]?.payload?.date;
                return date ? formatShortDate(String(date)) : null;
              }}
              formatter={(value, name) => (
                <div className="flex w-full items-center justify-between gap-4">
                  <span className="text-muted-foreground">{String(name)}</span>
                  <span className="font-mono font-medium text-foreground tabular-nums">{format(Number(value))}</span>
                </div>
              )}
            />
          }
        />
        {series.map((item) => (
          <Line
            key={item.name}
            type="monotone"
            dataKey={item.name}
            stroke={`var(--color-${item.name})`}
            strokeWidth={item.isBrand ? 2.5 : 1.5}
            dot={false}
            isAnimationActive={false}
          />
        ))}
      </LineChart>
    </ChartContainer>
  );
}

const citationShareConfig = {
  other: { label: "Other", color: "var(--chart-3)" },
  brand: { label: "Brand", color: "var(--chart-2)" },
} satisfies ChartConfig;

export function CitationShareChart({ data }: { data: { date: string; brand: number; other: number }[] }) {
  return (
    <ChartContainer config={citationShareConfig} className="aspect-auto h-full w-full">
      <AreaChart accessibilityLayer data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis
          dataKey="date"
          tickFormatter={formatShortDate}
          tickLine={false}
          axisLine={false}
          minTickGap={28}
          tickMargin={8}
        />
        <ChartTooltip
          content={
            <ChartTooltipContent
              indicator="line"
              labelFormatter={(_, payload) => {
                const date = payload?.[0]?.payload?.date;
                return date ? formatShortDate(String(date)) : null;
              }}
            />
          }
        />
        <Area
          dataKey="other"
          type="monotone"
          stackId="1"
          stroke="var(--color-other)"
          fill="var(--color-other)"
          fillOpacity={0.25}
          isAnimationActive={false}
        />
        <Area
          dataKey="brand"
          type="monotone"
          stackId="1"
          stroke="var(--color-brand)"
          fill="var(--color-brand)"
          fillOpacity={0.45}
          isAnimationActive={false}
        />
      </AreaChart>
    </ChartContainer>
  );
}

function shade(metric: Metric, value: number) {
  if (metric === "position") return Math.max(0, Math.min(1, (4 - value) / 3));
  return Math.max(0, Math.min(1, value));
}

function useShowModelColumns(fitWidth: number | null): boolean {
  const [viewportWide, setViewportWide] = useState(true);
  useEffect(() => {
    if (fitWidth !== null) return;
    const mq = window.matchMedia("(min-width: 768px)");
    const sync = () => setViewportWide(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, [fitWidth]);
  if (fitWidth !== null) return fitWidth >= 640;
  return viewportWide;
}

export function ModelGrid({
  companies,
  metric,
  maxRows,
}: {
  companies: LandscapeCompany[];
  metric: Metric;
  /** Cap visible rows (widget fit). Omit for Mentions full page. */
  maxRows?: number;
}) {
  const meta = METRIC_META[metric];
  const fit = useOptionalWidgetFit();
  const showModels = useShowModelColumns(fit ? fit.width : null);
  const [column, setColumn] = useState("all");
  const [bestFirst, setBestFirst] = useState(true);
  const sign = (lowerIsBetter(metric) ? 1 : -1) * (bestFirst ? 1 : -1);
  const valueOf = (company: LandscapeCompany) =>
    column === "all" ? company.totals[metric] : company.byModel[column as keyof LandscapeCompany["byModel"]][metric];
  const sorted = [...companies].sort((a, b) => sign * (valueOf(a) - valueOf(b)));
  const rows = typeof maxRows === "number" ? sorted.slice(0, Math.max(1, maxRows)) : sorted;
  const onSort = (next: string) => {
    if (column === next) setBestFirst((v) => !v);
    else {
      setColumn(next);
      setBestFirst(true);
    }
  };
  const descending = bestFirst !== lowerIsBetter(metric);
  const Arrow = descending ? IconArrowDown : IconArrowUp;
  return (
    <div className="min-h-0 min-w-0">
      <table className="w-full table-fixed text-sm">
        <thead className="bg-card shadow-[inset_0_-1px_0_var(--border)]">
          <tr className="text-xs text-muted-foreground">
            <th className="w-8 py-2 pl-2">
              <span className="sr-only">Rank</span>
            </th>
            <th className="py-2 pr-2 pl-2 text-left font-medium">Company</th>
            <th className="w-14 px-1 py-2 font-medium">
              <button
                type="button"
                onClick={() => onSort("all")}
                className={cn("relative cursor-pointer hover:text-foreground", column === "all" && "text-foreground")}
              >
                {column === "all" ? <Arrow className="absolute top-1/2 right-full mr-0.5 size-3 -translate-y-1/2" /> : null}
                All
              </button>
            </th>
            {showModels
              ? MODELS.map((item) => (
                  <th key={item.id} className="w-12 px-0.5 py-2 font-medium">
                    <button
                      type="button"
                      title={item.label}
                      onClick={() => onSort(item.id)}
                      className="cursor-pointer font-medium hover:text-foreground"
                    >
                      {item.label.slice(0, 2)}
                    </button>
                  </th>
                ))
              : null}
          </tr>
        </thead>
        <tbody>
          {rows.map((company, index) => (
            <tr key={company.name} className={cn("border-b last:border-0", company.isBrand && "bg-blue-50/70")}>
              <td className="py-1 pl-2 text-right text-xs tabular-nums text-muted-foreground">{index + 1}</td>
              <td className="py-1 pr-2 pl-2">
                <span className="flex min-w-0 items-center gap-2">
                  <Mark name={company.name} />
                  <span className={cn("truncate", company.isBrand && "font-semibold")}>{company.name}</span>
                </span>
              </td>
              <td className="px-1 py-1 text-center font-semibold tabular-nums">{meta.format(company.totals[metric])}</td>
              {showModels
                ? MODELS.map((item) => {
                    const value = company.byModel[item.id][metric];
                    return (
                      <td key={item.id} className="px-0.5 py-1">
                        <div
                          className="mx-auto w-full max-w-12 rounded-md py-1 text-center text-xs tabular-nums"
                          style={{ background: `rgba(37, 99, 235, ${0.06 + shade(metric, value) * 0.34})` }}
                        >
                          {meta.format(value)}
                        </div>
                      </td>
                    );
                  })
                : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function HeadlineCards({
  cards,
  companies,
  density = "lg",
}: {
  cards: Record<Metric, { value: number; change: number; series: { date: string; value: number }[] }>;
  companies: LandscapeCompany[];
  /** Widget-local density; omit for full-page Mentions-style layouts */
  density?: "xs" | "sm" | "md" | "lg";
}) {
  const compact = density === "xs" || density === "sm";
  const hideSpark = density === "xs" || density === "sm";
  const cols =
    density === "xs"
      ? "grid-cols-2"
      : density === "sm"
        ? "grid-cols-2"
        : density === "md"
          ? "grid-cols-2 @min-[520px]/widget:grid-cols-4"
          : "grid-cols-2 @min-[640px]/widget:grid-cols-4 xl:grid-cols-4";

  return (
    <div className={cn("grid min-w-0 gap-1.5", compact ? "gap-1.5" : "gap-3", cols)}>
      {(Object.keys(METRIC_META) as Metric[]).map((metric) => {
        const meta = METRIC_META[metric];
        const card = cards[metric];
        const grade = meta.grade(card.value, brandRank(companies, metric));
        const style = GRADE_STYLES[grade];
        const improved = lowerIsBetter(metric) ? card.change < 0 : card.change > 0;
        const Icon = improved ? IconArrowUpRight : IconArrowDownRight;
        return (
          <Link
            key={metric}
            href={meta.href}
            aria-label={`${meta.label}: view details`}
            className="group min-w-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          >
            <Card className={cn("relative gap-0 overflow-hidden py-0 shadow-none transition-shadow group-hover:shadow-md", style.card)}>
              <CardContent className={cn(compact ? "px-2 pt-2 pb-2" : "px-4 pt-4 sm:px-5")}>
                <div className="flex items-center justify-between gap-1">
                  <span className={cn("truncate font-semibold", compact ? "text-xs" : "text-sm", style.text)}>
                    {meta.label}
                  </span>
                  <Tooltip>
                    <TooltipTrigger
                      aria-label={`About ${meta.label}`}
                      className={cn("shrink-0 opacity-60 hover:opacity-100", style.text)}
                    >
                      <IconInfoCircle className="size-3.5" />
                    </TooltipTrigger>
                    <TooltipContent className="max-w-60">{meta.info}</TooltipContent>
                  </Tooltip>
                </div>
                <div className={cn("mt-0.5 flex items-baseline gap-1.5", compact ? "h-7" : "h-10")}>
                  <span
                    className={cn(
                      "font-bold tracking-tight tabular-nums",
                      compact ? "text-lg" : "text-3xl sm:text-4xl",
                      style.text,
                    )}
                  >
                    {meta.format(card.value)}
                  </span>
                  {Math.abs(card.change) >= 0.005 ? (
                    <span className={cn("inline-flex items-center font-medium", compact ? "text-xs" : "text-sm", style.text)}>
                      <Icon className={compact ? "size-3.5" : "size-4"} />
                      {meta.formatChange(card.change)}
                    </span>
                  ) : null}
                </div>
              </CardContent>
              {!hideSpark ? (
                <div className={cn("min-w-0 overflow-hidden [&_*]:cursor-pointer!", compact ? "mt-1 h-10" : "mt-2 h-16")}>
                  <Spark data={card.series} stroke={style.stroke} fill={style.fill} />
                </div>
              ) : null}
            </Card>
          </Link>
        );
      })}
    </div>
  );
}

export { modelLabel, modelLabel as modelName };
