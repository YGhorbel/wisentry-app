"use client";

import { ResponsesView } from "./responses-view";
import { SectionFrame } from "./section-frame";
import { SentimentView } from "./sentiment-view";

export function AnswersSection() {
  return (
    <SectionFrame section="answers">
      {({ tab, promptId }) =>
        tab === "responses" ? (
          <ResponsesView embedded={true} promptId={promptId} />
        ) : (
          <SentimentView embedded={true} promptId={promptId} />
        )
      }
    </SectionFrame>
  );
}
