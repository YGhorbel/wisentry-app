"use client";

import { Cell, Pie, PieChart, Tooltip } from "recharts";
import { ChartContainer } from "@/components/shadcn/chart";
import { cn } from "@/lib/utils";

export type RingSlice = {
  name: string;
  value: number;
  color: string;
  /** Drawn bold in the legend. */
  emphasis: boolean;
};

const percent = (value: number, total: number) => `${Math.round((value / total) * 100)}%`;

/**
 * Donut with the headline in the middle and a legend beside it. The ring is the
 * largest square that fits the box; the legend takes the rest and is dropped
 * (or row-capped) when the box is too small for it.
 */
export function RingChart({
  slices,
  center,
  maxLegendRows,
  className,
}: {
  slices: RingSlice[];
  center: string;
  /** Cap legend rows to fit a short widget. Omit to show every slice. */
  maxLegendRows?: number;
  className?: string;
}) {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);
  if (total === 0) return null;
  const legend = typeof maxLegendRows === "number" ? slices.slice(0, Math.max(0, maxLegendRows)) : slices;

  return (
    <div className={cn("@container/ring flex h-full min-h-0 w-full min-w-0 items-center gap-4", className)}>
      <div className="h-full min-h-0 min-w-0 flex-1 [container-type:size] @max-[300px]/ring:basis-full @min-[300px]/ring:flex-[1_1_50%]">
        <div
          className="relative mx-auto"
          style={{ width: "min(100cqw, 100cqh)", height: "min(100cqw, 100cqh)" }}
        >
          <ChartContainer config={{}} aria-hidden="true" className="aspect-square! size-full justify-stretch">
            <PieChart>
              <Pie
                data={slices}
                dataKey="value"
                nameKey="name"
                innerRadius="68%"
                outerRadius="100%"
                paddingAngle={1.5}
                stroke="none"
                startAngle={90}
                endAngle={-270}
                isAnimationActive={false}
              >
                {slices.map((slice) => (
                  <Cell key={slice.name} fill={slice.color} />
                ))}
              </Pie>
              <Tooltip
                content={({ active, payload }) => {
                  if (!active || !payload?.length) return null;
                  const slice = payload[0].payload as RingSlice;
                  return (
                    <div className="rounded-md border bg-background px-2 py-1 text-xs shadow-md">
                      {slice.name}: {percent(slice.value, total)}
                    </div>
                  );
                }}
              />
            </PieChart>
          </ChartContainer>
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <span
              className="font-bold tracking-tight tabular-nums"
              style={{ fontSize: "clamp(12px, 18cqmin, 30px)" }}
            >
              {center}
            </span>
          </div>
        </div>
      </div>
      <ul className="sr-only">
        {slices.map((slice) => (
          <li key={slice.name}>
            {slice.name}: {percent(slice.value, total)}
          </li>
        ))}
      </ul>
      {legend.length > 0 ? (
        <ul aria-hidden="true" className="hidden min-w-0 flex-1 divide-y text-sm @min-[300px]/ring:block">
          {legend.map((slice) => (
            <li key={slice.name} className="flex items-center gap-2 py-1.5">
              <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: slice.color }} />
              <span className={cn("truncate", slice.emphasis && "font-semibold")}>{slice.name}</span>
              <span className="ml-auto tabular-nums text-muted-foreground">{percent(slice.value, total)}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
