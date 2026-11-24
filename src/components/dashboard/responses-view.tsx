"use client";

import { useState } from "react";
import type { Answer } from "@/lib/dashboard/content";
import { cn } from "@/lib/utils";
import { FilterBar, PageHeader, Panel, modelName } from "./chrome";
import { useDashFilters } from "./shell";

const FILTERS = ["all", "positive", "neutral", "mixed", "negative"] as const;

export function ResponsesView({
  embedded = false,
  promptId = null,
  answers,
}: {
  embedded?: boolean;
  promptId?: string | null;
  answers: Answer[];
}) {
  const { model } = useDashFilters();
  const [query, setQuery] = useState("");
  const [side, setSide] = useState<(typeof FILTERS)[number]>("all");
  const rows = answers.filter((answer) => !promptId || answer.promptId === promptId)
    .filter((answer) => model === "all" || answer.model === model)
    .filter((answer) => side === "all" || answer.sentiment === side)
    .filter((answer) => `${answer.prompt} ${answer.text}`.toLowerCase().includes(query.toLowerCase()));

  return (
    <>
      {!embedded ? (
        <PageHeader
          title="Responses"
          subtitle="Every AI answer to your prompts."
          info="Sample answers. Nothing here was fetched from a model."
        >
          <FilterBar search={query} onSearch={setQuery} placeholder="Search responses" />
        </PageHeader>
      ) : (
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search responses"
          aria-label="Search responses"
          className="h-8 max-w-xs rounded-lg border border-border bg-background px-2.5 text-sm shadow-xs outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        />
      )}
      <div className="flex flex-wrap gap-2">
        {FILTERS.map((item) => (
          <button
            key={item}
            type="button"
            onClick={() => setSide(item)}
            className={cn("rounded-full px-3 py-1 text-xs capitalize", side === item ? "bg-foreground text-background" : "bg-white")}
          >
            {item}
            <span className="ml-1 opacity-70">
              {item === "all" ? answers.length : answers.filter((answer) => answer.sentiment === item).length}
            </span>
          </button>
        ))}
      </div>
      <div className="space-y-3">
        {rows.map((answer) => (
          <ResponseCard key={answer.id} answer={answer} />
        ))}
        {rows.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No responses match.</p>}
      </div>
    </>
  );
}

function ResponseCard({ answer }: { answer: Answer }) {
  return (
    <Panel>
      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <span className="rounded-full bg-muted px-2 py-0.5 font-medium text-foreground">{modelName(answer.model)}</span>
        <span className="capitalize">{answer.sentiment}</span>
      </div>
      <p className="mt-2 font-medium">{answer.prompt}</p>
      <p className="mt-2 text-sm">{answer.text}</p>
      <div className="mt-3 flex flex-wrap gap-2">
        {answer.citations.map((cite) => (
          <span key={cite.domain + cite.title} className="rounded-md bg-muted px-2 py-1 text-xs">
            {cite.title} · {cite.domain}
          </span>
        ))}
      </div>
    </Panel>
  );
}
