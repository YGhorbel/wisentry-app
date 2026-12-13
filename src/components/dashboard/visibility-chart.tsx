"use client";

import { useState } from "react";
import { CartesianGrid, Line, LineChart, XAxis, YAxis } from "recharts";
import { ChartContainer, ChartTooltip, type ChartConfig } from "@/components/shadcn/chart";
import { axisPercent, PERCENT_AXIS_WIDTH } from "@/lib/dashboard/axis";
import { formatShortDate } from "@/lib/dashboard/data";
import type { VisibilitySeries } from "@/lib/dashboard/visibility";
import { cn } from "@/lib/utils";
import { useOptionalWidgetFit } from "./widget-fit";

const BRAND_WIDTH = 3;
const COMPETITOR_WIDTH = 2;
const DIMMED_OPACITY = 0.25;

/** Legend that doubles as series focus: hover or tab to preview, click to pin. */
function SeriesLegend({
  series,
  active,
  pinned,
  onHover,
  onPin,
}: {
  series: VisibilitySeries[];
  active: string | null;
  pinned: string | null;
  onHover: (id: string | null) => void;
  onPin: (id: string | null) => void;
}) {
  return (
    <div
      role="toolbar"
      aria-label="Chart series"
      className="flex shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-1 pt-1.5"
      onMouseLeave={() => onHover(null)}
    >
      {series.map((item) => (
        <button
          key={item.id}
          type="button"
          aria-pressed={pinned === item.id}
          className="flex items-center gap-1.5 rounded-sm text-xs text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          style={{ opacity: active && active !== item.id ? 0.4 : 1 }}
          onMouseEnter={() => onHover(item.id)}
          onFocus={() => onHover(item.id)}
          onBlur={() => onHover(null)}
          onClick={() => onPin(pinned === item.id ? null : item.id)}
        >
          <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: item.color }} />
          {item.name}
        </button>
      ))}
    </div>
  );
}

function ChartTip({
  active,
  payload,
  names,
}: {
  active?: boolean;
  payload?: readonly { dataKey?: string | number; value?: unknown; payload?: { date?: string } }[];
  names: Map<string, VisibilitySeries>;
}) {
  if (!active || !payload?.length) return null;
  const date = payload[0]?.payload?.date;
  return (
    <div className="grid min-w-32 gap-1.5 rounded-lg border border-border/50 bg-background px-2.5 py-1.5 text-xs shadow-xl">
      {date ? <div className="font-medium">{formatShortDate(date)}</div> : null}
      {payload.map((item) => {
        const meta = names.get(String(item.dataKey));
        if (!meta || item.value == null) return null;
        return (
          <div key={meta.id} className="flex items-center gap-2">
            <span className="size-2.5 shrink-0 rounded-[2px]" style={{ backgroundColor: meta.color }} />
            <span className="flex-1 text-muted-foreground">{meta.name}</span>
            <span className="font-mono tabular-nums">{String(item.value)}%</span>
          </div>
        );
      })}
    </div>
  );
}

/** Brand vs competitor visibility lines. Fills its parent; axes and legend drop out in small boxes. */
export function VisibilityChart({
  dates,
  series,
  className,
}: {
  dates: string[];
  series: VisibilitySeries[];
  className?: string;
}) {
  const fit = useOptionalWidgetFit();
  const compact = fit?.density === "xs" || fit?.isShort === true;
  const [hovered, setHovered] = useState<string | null>(null);
  const [pinned, setPinned] = useState<string | null>(null);
  const active = pinned ?? hovered;

  const data = dates.map((date, i) => {
    const row: Record<string, string | number> = { date };
    for (const item of series) row[item.id] = item.values[i];
    return row;
  });
  const config = Object.fromEntries(
    series.map((item) => [item.id, { label: item.name, color: item.color }]),
  ) satisfies ChartConfig;
  const names = new Map(series.map((item) => [item.id, item]));
  const opacityFor = (id: string) => (active && active !== id ? DIMMED_OPACITY : 1);
  // Brand last so it stays on top where lines overlap.
  const ordered = [...series].sort((a, b) => Number(a.isBrand) - Number(b.isBrand));

  return (
    <div className={cn("flex h-full min-h-0 w-full min-w-0 flex-col", className)}>
      <ChartContainer config={config} className="aspect-auto! min-h-0 w-full min-w-0 flex-1 justify-stretch">
        <LineChart accessibilityLayer data={data} margin={{ top: 8, right: 8, left: 0, bottom: compact ? 0 : 4 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="date"
            tickFormatter={formatShortDate}
            tickLine={false}
            axisLine={false}
            tickMargin={8}
            minTickGap={compact ? 48 : 32}
            hide={compact}
          />
          <YAxis
            domain={[0, 100]}
            tickLine={false}
            axisLine={false}
            tickMargin={4}
            tickCount={5}
            width={PERCENT_AXIS_WIDTH}
            hide={compact}
            tickFormatter={axisPercent}
          />
          <ChartTooltip cursor={false} isAnimationActive={false} content={<ChartTip names={names} />} />
          {ordered.map((item) => (
            <Line
              key={item.id}
              dataKey={item.id}
              type="monotone"
              stroke={`var(--color-${item.id})`}
              strokeWidth={item.isBrand ? BRAND_WIDTH : COMPETITOR_WIDTH}
              strokeOpacity={opacityFor(item.id)}
              dot={false}
              activeDot={{ r: item.isBrand ? 4 : 3 }}
              isAnimationActive={false}
              connectNulls
            />
          ))}
        </LineChart>
      </ChartContainer>
      <ul aria-label="Visibility by series" className="sr-only">
        {series.map((item) => {
          if (item.values.length === 0) return <li key={item.id}>{item.name}: no data yet</li>;
          const latest = item.values[item.values.length - 1];
          return (
            <li key={item.id}>
              {item.name}: latest {latest}%, range {Math.min(...item.values)}% to {Math.max(...item.values)}%
            </li>
          );
        })}
      </ul>
      {compact ? null : (
        <SeriesLegend series={series} active={active} pinned={pinned} onHover={setHovered} onPin={setPinned} />
      )}
    </div>
  );
}
