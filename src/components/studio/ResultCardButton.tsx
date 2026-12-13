"use client";

import { BarChart3Icon } from "lucide-react";
import type { MouseEvent } from "react";

type Props = { title: string; expanded: boolean; onToggle: (opener: HTMLButtonElement) => void };

/** The "Share of voice, 30 days. Open" card in a chat message. It stays in the chat after the panel closes. */
export function ResultCardButton({ title, expanded, onToggle }: Props) {
  return (
    <button
      type="button"
      aria-expanded={expanded}
      onClick={(event: MouseEvent<HTMLButtonElement>) => onToggle(event.currentTarget)}
      className="mt-2 flex min-h-11 w-full max-w-full cursor-pointer items-center gap-3 rounded-xl border border-(--app-divider) bg-(--app-canvas) px-3 py-2 text-left text-sm hover:bg-(--app-sidebar)"
    >
      <BarChart3Icon aria-hidden className="size-5 shrink-0 text-(--app-primary)" />
      <span className="min-w-0 flex-1 break-words">{title}</span>
      <span className="shrink-0 font-medium text-(--app-heading)">{expanded ? "Close" : "Open"}</span>
    </button>
  );
}
