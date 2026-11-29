"use client";

import { ANSWERS } from "@/lib/dashboard/content";
import { BRAND } from "@/lib/dashboard/data";
import { Panel } from "./chrome";
import { EngineLabel } from "./engine-answer";
import { SectionFrame } from "./section-frame";
import { ShareView } from "./share-view";
import { VisibilityView } from "./visibility-view";

export function MentionRuns({ promptId }: { promptId: string }) {
  const rows = ANSWERS.filter((a) => a.promptId === promptId);
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted-foreground">
        Sample mention runs for this prompt — answers that name {BRAND.name}.
      </p>
      {rows.length === 0 ? (
        <p className="py-8 text-center text-sm text-muted-foreground">No mention runs for this prompt.</p>
      ) : (
        rows.map((answer) => (
          <Panel key={answer.id}>
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <EngineLabel model={answer.model} nameClassName="text-sm font-medium" />
              <span className="text-xs capitalize text-muted-foreground">{answer.sentiment}</span>
            </div>
            <p className="mt-2 text-sm leading-relaxed">{answer.text}</p>
          </Panel>
        ))
      )}
    </div>
  );
}

export function MentionsSection() {
  return (
    <SectionFrame section="mentions">
      {({ tab, promptId }) => {
        if (tab === "share") return <ShareView embedded={true} promptId={promptId} />;
        if (tab === "runs" && promptId) return <MentionRuns promptId={promptId} />;
        return <VisibilityView embedded={true} promptId={promptId} />;
      }}
    </SectionFrame>
  );
}
