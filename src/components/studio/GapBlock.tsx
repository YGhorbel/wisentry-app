"use client";

import { useId } from "react";
import { Button } from "@/components/shadcn/button";
import { GAP_TOPIC_LABELS, GAP_TOPIC_STATUS, type AnswerGap, type GapTopic } from "@/lib/studio/chat-answer";

type Props = {
  gaps: readonly AnswerGap[];
  /** Step 7 wires this to request_capability. Without it, every button is disabled and one note says why. */
  onAskTeam?: (topicId: GapTopic) => void;
};

const TAG = "inline-flex shrink-0 items-center rounded-full border border-dashed border-(--app-divider) px-2 py-0.5 text-xs text-(--app-text-muted)";

/**
 * "What we don't know yet" (founder chat step 5). One row per gap topic, first seen first, from fixed copy only: a gap's claim id is
 * never shown. Neutral, never red. Renders nothing for no gaps.
 */
export function GapBlock({ gaps, onAskTeam }: Props) {
  const headingId = useId();
  const topics = [...new Set(gaps.map((g) => g.topicId))];
  if (topics.length === 0) return null;
  return (
    <section aria-labelledby={headingId} className="mt-4 flex min-w-0 flex-col gap-2 border-t border-(--app-divider) pt-3">
      <h2 id={headingId} className="text-base font-semibold text-(--app-heading)">
        What we don&apos;t know yet
      </h2>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {topics.map((t) => (
          <li key={t} className="flex min-w-0 flex-col gap-1 text-sm">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <span className="min-w-0 break-words font-medium text-(--app-text)">{GAP_TOPIC_LABELS[t]}</span>
              <span className={TAG}>{GAP_TOPIC_STATUS[t].tag}</span>
            </div>
            <p className="text-(--app-text-muted)">{GAP_TOPIC_STATUS[t].note}</p>
            <Button
              type="button"
              variant="outline"
              disabled={!onAskTeam}
              onClick={onAskTeam ? () => onAskTeam(t) : undefined}
              className="min-h-11 w-fit sm:min-h-8"
            >
              Ask the team<span className="sr-only">: {GAP_TOPIC_LABELS[t]}</span>
            </Button>
          </li>
        ))}
      </ul>
      {onAskTeam ? null : <p className="text-xs text-(--app-text-muted)">Asking the team is not open yet.</p>}
    </section>
  );
}
