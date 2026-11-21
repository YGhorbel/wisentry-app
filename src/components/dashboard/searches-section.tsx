"use client";

import { FANOUT } from "@/lib/dashboard/content";
import { FanoutView } from "./fanout-view";
import { Panel } from "./chrome";
import { PromptResearchTab } from "./prompt-research-tab";
import { SectionFrame } from "./section-frame";

function WebQueries({ promptId }: { promptId: string }) {
  const row = FANOUT.find((item) => item.id === promptId);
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

export function SearchesSection() {
  return (
    <SectionFrame section="searches" showFilterBar>
      {({ tab, promptId }) => {
        if (tab === "prompt-research") return <PromptResearchTab />;
        if (tab === "web-queries" && promptId) return <WebQueries promptId={promptId} />;
        return <FanoutView embedded={true} promptId={promptId} />;
      }}
    </SectionFrame>
  );
}
