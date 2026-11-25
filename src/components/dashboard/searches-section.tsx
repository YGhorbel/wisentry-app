"use client";

import { FANOUT, FANOUT_STATS, FANOUT_TERMS, FANOUT_TOP_QUERIES, FANOUT_WORD_CHANGES } from "@/lib/dashboard/content";
import type { PromptResearchView, SearchesView, Sourced } from "@/lib/dashboard/source/types";
import { FanoutView } from "./fanout-view";
import { Panel } from "./chrome";
import { PromptResearchTab } from "./prompt-research-tab";
import { SectionFrame } from "./section-frame";
import { SourcedState } from "./sourced-state";

function WebQueriesBody({ data, promptId }: { data: SearchesView; promptId: string }) {
  const row = data.prompts.find((item) => item.id === promptId);
  if (!row) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No web queries for this prompt.</p>;
  }
  return (
    <Panel
      title="Web Queries"
      extra={
        <span className="text-xs text-muted-foreground">
          {row.queries} queries · {row.avg} avg
        </span>
      }
    >
      <ul className="space-y-2">
        {row.variations.map((v) => (
          <li key={v.query} className="flex items-baseline justify-between gap-4 text-sm">
            <span className="min-w-0 break-words">{v.query}</span>
            <span className="shrink-0 tabular-nums text-muted-foreground">{v.count}×</span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function WebQueries({ value, promptId }: { value: Sourced<SearchesView>; promptId: string }) {
  return <SourcedState value={value}>{(data) => <WebQueriesBody data={data} promptId={promptId} />}</SourcedState>;
}

/** Shown when the page passes no `searches` (no server load): the built-in sample, labelled SAMPLE. */
const SAMPLE_SEARCHES: Sourced<SearchesView> = {
  status: "ok",
  mode: "sample",
  isSample: true,
  asOf: new Date(0).toISOString(),
  data: { stats: FANOUT_STATS, prompts: FANOUT, topQueries: FANOUT_TOP_QUERIES, terms: FANOUT_TERMS, wordChanges: FANOUT_WORD_CHANGES },
};

/** `promptResearch` and `searches` come from the server load. Without it the tab shows its built-in sample. */
export function SearchesSection({ promptResearch, searches = SAMPLE_SEARCHES }: { promptResearch?: Sourced<PromptResearchView>; searches?: Sourced<SearchesView> } = {}) {
  return (
    <SectionFrame section="searches" showFilterBar>
      {({ tab, promptId }) => {
        if (tab === "prompt-research") return promptResearch ? <PromptResearchTab value={promptResearch} /> : <PromptResearchTab />;
        if (tab === "web-queries" && promptId) return <WebQueries value={searches} promptId={promptId} />;
        return <FanoutView value={searches} embedded={true} promptId={promptId} />;
      }}
    </SectionFrame>
  );
}
