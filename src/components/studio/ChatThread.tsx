"use client";

import type { PlaygroundMessage, RunRow } from "@/lib/studio";
import { ResultCardButton } from "./ResultCardButton";
import { RunFooter } from "./RunFooter";

type Props = {
  messages: PlaygroundMessage[];
  openPanelItemId: string | null;
  onToggleCard: (panelItemId: string, opener: HTMLButtonElement) => void;
  /** Run summary per agent message id, shown as a footer. */
  runs?: Record<string, RunRow>;
};

/** Messages as a polite live log. Agent messages carry their result cards. */
export function ChatThread({ messages, openPanelItemId, onToggleCard, runs }: Props) {
  return (
    <div role="log" aria-live="polite" aria-label="Conversation" className="flex min-w-0 flex-col gap-4 px-4 py-4">
      {messages.map((m) => (
        <div key={m.id} className={m.role === "user" ? "flex justify-end" : "flex justify-start"}>
          <div
            className={`min-w-0 max-w-[85%] break-words rounded-2xl border border-(--app-divider) px-4 py-3 text-base ${
              m.role === "user" ? "bg-(--app-sidebar)" : "bg-white"
            }`}
          >
            <p>{m.text}</p>
            {m.resultCards.map((c) => (
              <ResultCardButton
                key={c.id}
                title={c.title}
                expanded={openPanelItemId === c.panelItemId}
                onToggle={(opener) => onToggleCard(c.panelItemId, opener)}
              />
            ))}
            {runs?.[m.id] ? <RunFooter run={runs[m.id]!} /> : null}
          </div>
        </div>
      ))}
    </div>
  );
}
