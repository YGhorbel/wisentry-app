"use client";

import Link from "next/link";
import { Cell, Pie, PieChart } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import { ANSWERS } from "@/lib/dashboard/content";
import { modelLabel } from "@/lib/dashboard/data";
import { cn } from "@/lib/utils";
import { useBoardData, useLive } from "./board-data";
import { FitPanel, useSnap } from "./board-widgets-shared";
import { ModelGrid } from "./chrome";
import { EngineLabel } from "./engine-answer";
import { useDashFilters } from "./shell";
import { WidgetChartSlot, useVisibleCount, useWidgetFit } from "./widget-fit";

const SIDES = ["positive", "mixed", "neutral", "negative"] as const;
const SENTIMENT_COLORS: Record<(typeof SIDES)[number], string> = {
  positive: "var(--chart-2)",
  mixed: "var(--chart-3)",
  neutral: "var(--chart-4)",
  negative: "var(--chart-5)",
};

function countSentiments(answers: { sentiment: string }[]) {
  const counts = { positive: 0, neutral: 0, mixed: 0, negative: 0 };
  for (const a of answers) if (a.sentiment in counts) counts[a.sentiment as keyof typeof counts] += 1;
  return counts;
}

export function SentimentWidget() {
  const { model, range } = useDashFilters();
  const { density, isNarrow } = useWidgetFit();
  const data = useSnap(range, model);
  const brand = data.companies.find((c) => c.isBrand);
  const live = useBoardData() !== null;
  const answers = useLive("answers")?.answers;
  const mentions = useLive("mentions");
  const hasScore = !live || mentions !== null;
  const score = Math.round((brand?.totals.sentiment ?? 0) * 100);
  // Live: counted from the founder's answers (board model filter applied). Sample: the sample split.
  const counts = answers ? countSentiments(answers.filter((a) => model === "all" || a.model === model)) : { positive: 248, neutral: 96, mixed: 71, negative: 40 };
  const total = Math.max(1, Object.values(counts).reduce((sum, n) => sum + n, 0));
  const pieR = density === "xs" ? { inner: 22, outer: 36 } : { inner: 32, outer: 50 };

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/answers" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Answers
        </Link>
      }
    >
      <div className="flex h-full min-h-0 flex-col gap-2">
        <div className={cn("grid min-h-0 flex-1 gap-2", isNarrow ? "grid-cols-1" : "grid-cols-[minmax(0,100px)_1fr]")}>
          <div className="shrink-0">
            <p className={cn("font-bold tabular-nums", density === "xs" ? "text-2xl" : "text-4xl")}>{hasScore ? score : "—"}</p>
            <p className="text-xs text-muted-foreground">out of 100</p>
          </div>
          <WidgetChartSlot className="mx-auto w-full max-w-[160px]">
            <ChartContainer
              config={
                Object.fromEntries(
                  SIDES.map((side) => [side, { label: side, color: SENTIMENT_COLORS[side] }]),
                ) as ChartConfig
              }
              className="aspect-auto! h-full w-full min-h-0"
            >
              <PieChart>
                <ChartTooltip content={<ChartTooltipContent nameKey="side" />} />
                <Pie
                  data={SIDES.map((side) => ({ side, value: counts[side] }))}
                  dataKey="value"
                  nameKey="side"
                  innerRadius={pieR.inner}
                  outerRadius={pieR.outer}
                  strokeWidth={2}
                >
                  {SIDES.map((side) => (
                    <Cell key={side} fill={SENTIMENT_COLORS[side]} />
                  ))}
                </Pie>
              </PieChart>
            </ChartContainer>
          </WidgetChartSlot>
        </div>
        <div className="flex shrink-0 flex-col gap-1">
          {SIDES.map((side) => (
            <div key={side} className="flex items-center gap-2 text-xs">
              <span className="w-14 capitalize text-muted-foreground">{side}</span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                <div className="h-full rounded-full bg-azure" style={{ width: `${(counts[side] / total) * 100}%` }} />
              </div>
              <span className="w-8 text-right tabular-nums">{counts[side]}</span>
            </div>
          ))}
        </div>
      </div>
    </FitPanel>
  );
}

export function SentimentByModelWidget() {
  const { model, range } = useDashFilters();
  const data = useSnap(range, model);
  const rows = useVisibleCount(36, 24, 3);

  return (
    <FitPanel className="h-full">
      <div className="min-h-0 flex-1">
        <ModelGrid companies={data.companies} metric="sentiment" maxRows={rows} />
      </div>
      {model !== "all" ? (
        <p className="mt-1 shrink-0 text-xs text-muted-foreground">Board filter: {modelLabel(model)}</p>
      ) : null}
    </FitPanel>
  );
}

export function ResponsesWidget() {
  const { model } = useDashFilters();
  const filtered = (useLive("answers")?.answers ?? ANSWERS).filter((answer) => model === "all" || answer.model === model);
  const n = useVisibleCount(88, 8, 2);

  return (
    <FitPanel
      className="h-full"
      extra={
        <Link href="/dashboard/answers?tab=responses" className="widget-hide-narrow text-xs text-primary hover:underline">
          Open Responses
        </Link>
      }
    >
      <ul className="flex h-full min-h-0 flex-col gap-1.5">
        {filtered.slice(0, n).map((answer) => (
          <li key={answer.id} className="min-h-0 rounded-lg border border-border p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <EngineLabel model={answer.model} nameClassName="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground" />
              <span className="capitalize">{answer.sentiment}</span>
            </div>
            <p className="mt-1 line-clamp-2 font-medium">{answer.prompt}</p>
            <p className="mt-0.5 line-clamp-2 text-muted-foreground">{answer.text}</p>
          </li>
        ))}
      </ul>
    </FitPanel>
  );
}

export function SentimentQuotesWidget() {
  const { model } = useDashFilters();
  const { isNarrow } = useWidgetFit();
  const answers = useLive("answers")?.answers ?? ANSWERS;
  const praise = answers.filter(
    (a) => a.sentiment === "positive" && (model === "all" || a.model === model),
  ).slice(0, 2);
  const criticism = answers.filter(
    (a) => a.sentiment === "negative" && (model === "all" || a.model === model),
  ).slice(0, 2);

  return (
    <FitPanel className="h-full">
      <div className={cn("grid h-full min-h-0 gap-2", isNarrow ? "grid-cols-1" : "@min-[480px]/widget:grid-cols-2")}>
        <div className="min-h-0">
          <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Praise</p>
          <ul className="flex flex-col gap-1.5">
            {praise.map((a) => (
              <li key={a.id} className="rounded-lg border border-border p-2 text-xs leading-relaxed">
                <EngineLabel model={a.model} nameClassName="font-medium" />
                <p className="line-clamp-3">“{a.text.slice(0, 140)}…”</p>
              </li>
            ))}
          </ul>
        </div>
        <div className="min-h-0">
          <p className="mb-1 text-xs font-medium tracking-wide text-muted-foreground uppercase">Criticism</p>
          <ul className="flex flex-col gap-1.5">
            {criticism.map((a) => (
              <li key={a.id} className="rounded-lg border border-border p-2 text-xs leading-relaxed">
                <EngineLabel model={a.model} nameClassName="font-medium" />
                <p className="line-clamp-3">“{a.text.slice(0, 140)}…”</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </FitPanel>
  );
}
