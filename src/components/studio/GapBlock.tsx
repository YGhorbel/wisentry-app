"use client";

import Link from "next/link";
import { useId } from "react";
import { Button } from "@/components/shadcn/button";
import type { InboxItem } from "@/lib/dashboard/inbox";
import { ASK_STATE_COPY, askStateOf, INBOX_HREF, type AskState } from "@/lib/studio/ask-state";
import { GAP_TOPIC_LABELS, GAP_TOPIC_STATUS, type AnswerGap, type GapTopic } from "@/lib/studio/chat-answer";

type Props = {
  gaps: readonly AnswerGap[];
  /** Step 7 wires this to request_capability. Without it, every button is disabled and one note says why. */
  onAskTeam?: (topicId: GapTopic) => void;
  /** Q3 (#265): the project's inbox, so each row shows its request's state. Without it, every row is idle. */
  inbox?: readonly InboxItem[];
};

const TAG = "inline-flex shrink-0 items-center rounded-full border border-dashed border-(--app-divider) px-2 py-0.5 text-xs text-(--app-text-muted)";

/**
 * "What we don't know yet" (founder chat step 5). One row per gap topic, first seen first, from fixed copy only: a gap's claim id is
 * never shown. Neutral, never red. Renders nothing for no gaps. Each row shows its request state from the inbox (Q3): fixed lines only.
 */
export function GapBlock({ gaps, onAskTeam, inbox = [] }: Props) {
  const headingId = useId();
  const rows = new Map<GapTopic, AskState>();
  for (const g of gaps) if (!rows.has(g.topicId)) rows.set(g.topicId, askStateOf(inbox, g.topicId, g.kind));
  if (rows.size === 0) return null;
  const anyButton = [...rows.values()].some((s) => ASK_STATE_COPY[s].button);
  return (
    <section aria-labelledby={headingId} className="mt-4 flex min-w-0 flex-col gap-2 border-t border-(--app-divider) pt-3">
      <h2 id={headingId} className="text-base font-semibold text-(--app-heading)">
        What we don&apos;t know yet
      </h2>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {[...rows].map(([t, state]) => {
          const copy = ASK_STATE_COPY[state];
          return (
            <li key={t} className="flex min-w-0 flex-col gap-1 text-sm">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 break-words font-medium text-(--app-text)">{GAP_TOPIC_LABELS[t]}</span>
                <span className={TAG}>{GAP_TOPIC_STATUS[t].tag}</span>
              </div>
              <p className="text-(--app-text-muted)">{GAP_TOPIC_STATUS[t].note}</p>
              {copy.line ? (
                <p className="flex min-w-0 flex-wrap items-center gap-2 text-(--app-text)">
                  <span>{copy.line}</span>
                  {copy.link ? (
                    <Link href={INBOX_HREF} className="underline underline-offset-2">
                      {copy.link}
                    </Link>
                  ) : null}
                </p>
              ) : null}
              {copy.button ? (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!onAskTeam}
                  onClick={onAskTeam ? () => onAskTeam(t) : undefined}
                  className="min-h-11 w-fit sm:min-h-8"
                >
                  Ask the team<span className="sr-only">: {GAP_TOPIC_LABELS[t]}</span>
                </Button>
              ) : null}
            </li>
          );
        })}
      </ul>
      {onAskTeam || !anyButton ? null : <p className="text-xs text-(--app-text-muted)">Asking the team is not open yet.</p>}
    </section>
  );
}
