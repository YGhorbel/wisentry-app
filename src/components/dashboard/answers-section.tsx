"use client";

import type { AnswersView, Sourced } from "@/lib/dashboard/source/types";
import { ResponsesView } from "./responses-view";
import { SectionFrame } from "./section-frame";
import { SentimentView } from "./sentiment-view";
import { SourcedState } from "./sourced-state";

/** `answers` comes from the server load; each tab shows it through SourcedState (sample badge, empty, error). */
export function AnswersSection({ answers }: { answers: Sourced<AnswersView> }) {
  return (
    <SectionFrame section="answers">
      {({ tab, promptId }) => (
        <SourcedState value={answers}>
          {(data) =>
            tab === "responses" ? (
              <ResponsesView embedded={true} promptId={promptId} answers={data.answers} />
            ) : (
              <SentimentView embedded={true} promptId={promptId} answers={data.answers} isSample={answers.status === "ok" && answers.isSample} />
            )
          }
        </SourcedState>
      )}
    </SectionFrame>
  );
}
