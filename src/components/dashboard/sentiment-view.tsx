"use client";

import { Cell, Pie, PieChart } from "recharts";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/shadcn/chart";
import type { Answer } from "@/lib/dashboard/content";
import { snapshot } from "@/lib/dashboard/data";
import { FilterBar, ModelGrid, PageHeader, Panel } from "./chrome";
import { EngineLabel } from "./engine-answer";
import { deriveSentiment, deriveSentimentByModel } from "./sentiment-derive";
import { useDashFilters } from "./shell";

const SIDES = ["positive", "mixed", "neutral", "negative"] as const;

const SENTIMENT_COLORS: Record<(typeof SIDES)[number], string> = {
  positive: "var(--chart-2)",
  mixed: "var(--chart-3)",
  neutral: "var(--chart-4)",
  negative: "var(--chart-5)",
};

export function SentimentView({
  embedded = false,
  promptId = null,
  answers,
  isSample = true,
}: {
  embedded?: boolean;
  promptId?: string | null;
  answers: Answer[];
  /** True for the SAMPLE fallback (the default, so the label is never lost); false for live answers. */
  isSample?: boolean;
}) {
  const { model, range } = useDashFilters();
  const data = snapshot(range, model);
  const scopedAnswers = answers.filter((a) => !promptId || a.promptId === promptId);
  const { counts, total, score, byPrompt } = deriveSentiment(scopedAnswers);
  const byModel = deriveSentimentByModel(scopedAnswers);

  if (total === 0) {
    return (
      <Panel title="Sentiment">
        <p className="text-sm text-muted-foreground">No answers to score yet</p>
      </Panel>
    );
  }

  return (
    <>
      {!embedded ? (
        <PageHeader
          title="Sentiment"
          subtitle="How AI answers describe your brand when they mention it."
          info={`Positive counts as 100, neutral and mixed as 50, negative as 0.${isSample ? " Sample data." : ""}`}
        >
          <FilterBar />
        </PageHeader>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[280px_minmax(0,1fr)_minmax(0,1fr)]">
        <Panel title="Score">
          <p className="text-5xl font-bold tabular-nums text-foreground">{score}</p>
          <p className="mt-1 text-sm text-muted-foreground">out of 100</p>
          <div className="mt-4 flex flex-col gap-2">
            {SIDES.map((side) => (
              <div key={side} className="flex items-center gap-2 text-sm">
                <span className="w-16 capitalize text-muted-foreground">{side}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-azure" style={{ width: `${(counts[side] / total) * 100}%` }} />
                </div>
                <span className="w-8 text-right tabular-nums">{counts[side]}</span>
              </div>
            ))}
          </div>
        </Panel>
        <Panel title="Distribution">
          <div className="mx-auto h-[220px] w-full max-w-[240px]">
            <ChartContainer
              config={
                Object.fromEntries(
                  SIDES.map((side) => [side, { label: side, color: SENTIMENT_COLORS[side] }]),
                ) as ChartConfig
              }
              className="aspect-auto h-full w-full"
            >
              <PieChart>
                <ChartTooltip content={<ChartTooltipContent nameKey="side" />} />
                <Pie
                  data={SIDES.map((side) => ({ side, value: counts[side] }))}
                  dataKey="value"
                  nameKey="side"
                  innerRadius={55}
                  outerRadius={85}
                  strokeWidth={2}
                >
                  {SIDES.map((side) => (
                    <Cell key={side} fill={`var(--color-${side})`} />
                  ))}
                </Pie>
              </PieChart>
            </ChartContainer>
          </div>
        </Panel>
        <Panel title="Sentiment by model">
          {isSample ? (
            <ModelGrid companies={data.companies} metric="sentiment" />
          ) : (
            <table className="w-full text-sm" data-testid="sentiment-by-model">
              <tbody>
                {byModel.map((row) => (
                  <tr key={row.model} data-testid={`sbm-${row.model}`} className="border-t border-border first:border-t-0">
                    <td className="py-2">{row.label}</td>
                    {row.score === null ? (
                      <td className="py-2 text-right text-muted-foreground">No answers yet</td>
                    ) : (
                      <>
                        <td className="py-2 text-right tabular-nums">{row.score}</td>
                        <td className="w-20 py-2 text-right tabular-nums text-muted-foreground">{row.total} answers</td>
                      </>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Panel>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        {(["positive", "negative"] as const).map((side) => (
          <Panel key={side} title={side === "positive" ? "Praise" : "Criticism"}>
            <div className="space-y-3">
              {scopedAnswers
                .filter((answer) =>
                  side === "positive" ? answer.sentiment === "positive" : answer.sentiment === "negative",
                )
                .map((answer) => (
                  <blockquote key={answer.id} className="border-l-2 border-border pl-3 text-sm">
                    {answer.text}
                    <footer className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                      <EngineLabel model={answer.model} nameClassName="font-medium text-foreground" />
                      <span>{answer.prompt}</span>
                    </footer>
                  </blockquote>
                ))}
            </div>
          </Panel>
        ))}
      </div>
      <Panel title="By prompt">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-2 font-medium">Prompt</th>
              <th className="py-2 text-right font-medium">Score</th>
              <th className="py-2 text-right font-medium">Mentions</th>
            </tr>
          </thead>
          <tbody>
            {byPrompt.map((prompt) => (
              <tr key={prompt.promptId} className="border-t border-border">
                <td className="py-2">{prompt.prompt}</td>
                <td className="py-2 text-right tabular-nums">{prompt.score}</td>
                <td className="py-2 text-right tabular-nums text-muted-foreground">{prompt.mentions}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
