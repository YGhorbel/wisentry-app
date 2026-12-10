"use client";

import Link from "next/link";
import {
  FANOUT,
  FANOUT_STATS as SAMPLE_FANOUT_STATS,
  FANOUT_TOP_QUERIES,
  FANOUT_WORD_CHANGES,
} from "@/lib/dashboard/content";
import { cn } from "@/lib/utils";
import { useLive } from "./board-data";
import { FitPanel } from "./board-widgets-shared";
import { useVisibleCount, useWidgetFit } from "./widget-fit";

export function FanoutWidget() {
  const FANOUT_STATS = useLive("searches")?.stats ?? SAMPLE_FANOUT_STATS;
  const { density } = useWidgetFit();
  const n = useVisibleCount(28, 88, 2);

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/searches" className="widget-hide-narrow text-xs text-(--app-link) hover:underline">
          Open Searches
        </Link>
      }
    >
      <div className="mb-2 grid shrink-0 grid-cols-3 gap-1.5 text-center">
        <div className="rounded-lg border border-border p-1.5">
          <p className="text-xs text-muted-foreground">Answers</p>
          <p className={cn("font-bold tabular-nums", density === "xs" ? "text-base" : "text-xl")}>{FANOUT_STATS.totalRuns}</p>
        </div>
        <div className="rounded-lg border border-border p-1.5">
          <p className="text-xs text-muted-foreground">Searched</p>
          <p className={cn("font-bold tabular-nums", density === "xs" ? "text-base" : "text-xl")}>{FANOUT_STATS.fanoutRuns}</p>
        </div>
        <div className="rounded-lg border border-border p-1.5">
          <p className="text-xs text-muted-foreground">Avg searches</p>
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

export function FanoutPromptsWidget() {
  const n = useVisibleCount(40, 8, 3);
  return (
    <FitPanel className="h-full">
      <ul className="flex h-full min-h-0 flex-col gap-1.5 text-sm">
        {(useLive("searches")?.prompts ?? FANOUT).slice(0, n).map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3 rounded-lg border border-border px-2 py-1.5">
            <span className="min-w-0 truncate">{row.text}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">
              {row.queries} searches · {row.avg} avg
            </span>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

export function TopQueriesWidget() {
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

export function QueryWordsWidget() {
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
