"use client";

import type { InboxItem } from "@/lib/dashboard/inbox";
import type { RunRow } from "@/lib/studio";
import { progressOf, userTextOf, type StudioUIMessage } from "@/lib/studio/chat-parts";
import { AnswerState } from "./AnswerStates";
import { MessageParts } from "./MessageParts";
import { RunFooter } from "./RunFooter";

type Props = {
  messages: StudioUIMessage[];
  openPanelItemId: string | null;
  onToggleCard: (panelItemId: string, opener: HTMLButtonElement) => void;
  onApproval: (id: string, approved: boolean) => void;
  /** Chips and suggestions prefill the composer. */
  onAsk: (question: string) => void;
  /** Offered on the latest message's failure states only. */
  onRetry?: () => void;
  onOpen?: (panelItemId: string) => void;
  /** An answer is on its way: the log is busy and ends with the progress line until it lands. */
  busy?: boolean;
  /** Run summary per agent message id, shown as a footer. */
  runs?: Record<string, RunRow>;
  /** The project's inbox, for the gap rows' request state (Q3, #265). */
  inbox?: readonly InboxItem[];
};

/** Messages as a polite live log, each through `MessageParts` (founder chat step 4). */
export function ChatThread({ messages, openPanelItemId, onToggleCard, onApproval, onAsk, onRetry, onOpen, busy, runs, inbox }: Props) {
  const last = messages.at(-1);
  // A step 5 answer shows its own progress line (or the whole answer) in its bubble, so the chart loading line stays out of the way.
  const ownProgress =
    last?.role === "assistant" && last.parts.some((p) => p.type === "data-answer" || progressOf(p) !== null);
  // Each assistant message answers the user turn before it. That text is only compared, never shown.
  const questionFor = new Map<string, string>();
  let question = "";
  for (const m of messages) {
    if (m.role === "user") question = userTextOf(m);
    else questionFor.set(m.id, question);
  }
  return (
    <div
      role="log"
      aria-live="polite"
      aria-label="Conversation"
      aria-busy={busy || undefined}
      className="flex min-w-0 flex-col gap-4 px-4 py-4"
    >
      {messages.map((m) => {
        const run = runs?.[m.id];
        return (
          <MessageParts
            key={m.id}
            message={m}
            question={questionFor.get(m.id)}
            openPanelItemId={openPanelItemId}
            onToggleCard={onToggleCard}
            onApproval={onApproval}
            onAsk={onAsk}
            onRetry={m === last && !busy ? onRetry : undefined}
            onOpen={onOpen}
            busy={busy}
            streaming={busy && m === last}
            footer={run ? <RunFooter run={run} /> : undefined}
            inbox={inbox}
          />
        );
      })}
      {busy && !ownProgress ? (
        <div className="flex justify-start">
          <div className="min-w-0 max-w-[85%] break-words rounded-2xl border border-(--app-divider) bg-white px-4 py-3 text-base">
            <AnswerState kind="loading" closest={[]} onAsk={onAsk} />
          </div>
        </div>
      ) : null}
    </div>
  );
}
