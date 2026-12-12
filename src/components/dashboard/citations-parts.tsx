"use client";

import { Area, AreaChart, CartesianGrid, XAxis } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import { cn } from "@/lib/utils";
import { Panel } from "./chrome";
import { InfoToggletip } from "./info-toggletip";

export function StatCard({
  title,
  tip,
  value,
  className,
}: {
  title: string;
  tip: string;
  value: string;
  className?: string;
}) {
  return (
    <Panel className={className}>
      <div className="flex items-center gap-1 text-xs text-muted-foreground">
        <p>{title}</p>
        <InfoToggletip label={title} className="-my-3 md:-my-2">
          {tip}
        </InfoToggletip>
      </div>
      <p className="text-3xl font-bold tabular-nums">{value}</p>
    </Panel>
  );
}

export function UnderlineTabs<T extends string>({
  tabs,
  activeKey,
  onSelect,
}: {
  tabs: readonly { key: T; label: string }[];
  activeKey: T | string;
  onSelect: (key: T) => void;
}) {
  return (
    <nav className="-mb-px flex gap-4 overflow-x-auto border-b border-border" aria-label="Tabs">
      {tabs.map(({ key, label }) => (
        <button
          key={key}
          type="button"
          onClick={() => onSelect(key)}
          className={cn(
            "shrink-0 cursor-pointer whitespace-nowrap border-b-2 pb-2.5 text-xs font-medium transition-colors",
            activeKey === key
              ? "border-foreground text-foreground"
              : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
          )}
        >
          {label}
        </button>
      ))}
    </nav>
  );
}

export function StackedShareChart({
  data,
  config,
  keys,
}: {
  data: Array<Record<string, string | number>>;
  config: ChartConfig;
  keys: string[];
}) {
  return (
    <ChartContainer config={config} className="aspect-auto h-full w-full">
      <AreaChart accessibilityLayer data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
        <CartesianGrid vertical={false} />
        <XAxis dataKey="date" tickLine={false} axisLine={false} minTickGap={28} tickMargin={8} />
        <ChartTooltip content={<ChartTooltipContent indicator="line" />} />
        {keys.map((key) => (
          <Area
            key={key}
            dataKey={key}
            type="monotone"
            stackId="1"
            stroke={`var(--color-${key})`}
            fill={`var(--color-${key})`}
            fillOpacity={0.35}
            isAnimationActive={false}
          />
        ))}
      </AreaChart>
    </ChartContainer>
  );
}

export function stripUrl(url: string) {
  return url.replace(/^https?:\/\//, "").replace(/^www\./, "");
}
