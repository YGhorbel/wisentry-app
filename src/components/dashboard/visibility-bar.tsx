"use client";

import { IconInfoCircle } from "@tabler/icons-react";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";
import { GRADE_STYLES } from "@/lib/dashboard/data";
import { visibilityGrade, type VisibilityTotals } from "@/lib/dashboard/visibility";
import { cn } from "@/lib/utils";
import { Spark } from "./chrome";

/** Elmo's visibility bar: one colored strip with the headline rate, a trend and run totals. */
export function VisibilityBar({
  totals,
  className,
  isSample = true,
}: {
  totals: VisibilityTotals;
  className?: string;
  /** Defaults to true so the "Sample data." note is never lost. */
  isSample?: boolean;
}) {
  const style = GRADE_STYLES[visibilityGrade(totals.pct)];
  const showTrend = totals.series.length > 7;

  if (totals.runs === 0) {
    return (
      <div className={cn("rounded-lg border border-border/60 bg-(--app-sidebar) px-3 py-2 text-sm text-muted-foreground", className)}>
        No visibility data for the selected filters.
      </div>
    );
  }

  return (
    <div
      className={cn(
        "@container/vis flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-lg border px-3 py-2",
        style.card,
        className,
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span className={cn("text-base font-semibold whitespace-nowrap @md/vis:text-lg", style.text)}>
          {totals.pct}% <span className="font-normal">Visibility</span>
        </span>
        {showTrend ? (
          <div className="hidden h-6 w-24 shrink-0 @md/vis:block">
            <Spark data={totals.series} stroke={style.stroke} fill={style.fill} />
          </div>
        ) : null}
        <Tooltip>
          <TooltipTrigger
            render={<IconInfoCircle className={cn("size-3.5 shrink-0 cursor-help", style.text)} aria-label="About visibility" />}
          />
          <TooltipContent side="bottom" className="max-w-xs text-sm">
            Share of AI answers that mention your brand, across the {totals.prompts} prompt
            {totals.prompts === 1 ? "" : "s"} shown and the selected filters.{isSample ? " Sample data." : null}
          </TooltipContent>
        </Tooltip>
      </div>
      <div className={cn("flex items-center gap-x-3 text-xs whitespace-nowrap @md/vis:text-sm", style.text)}>
        <span>
          <span className="font-medium tabular-nums">{totals.prompts.toLocaleString()}</span> prompts
        </span>
        <span>
          <span className="font-medium tabular-nums">{totals.runs.toLocaleString()}</span> runs
        </span>
        <span className="hidden @sm/vis:inline">
          <span className="font-medium tabular-nums">{totals.citations.toLocaleString()}</span> citations
        </span>
      </div>
    </div>
  );
}
