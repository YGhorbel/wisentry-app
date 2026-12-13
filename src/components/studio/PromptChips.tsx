"use client";

import { Button } from "@/components/shadcn/button";
import { STARTER_PROMPTS } from "@/lib/studio";

/** Starter prompts as pills. Clicking fills the composer and never sends. One scrollable row on small screens. */
export function PromptChips({ onPick, prompts = STARTER_PROMPTS }: { onPick: (prompt: string) => void; prompts?: readonly string[] }) {
  return (
    <div className="studio-chips -mx-1 flex gap-2 overflow-x-auto px-1 pb-1 sm:flex-wrap sm:overflow-visible" aria-label="Starter prompts" role="group">
      {prompts.map((prompt) => (
        <Button
          key={prompt}
          type="button"
          variant="outline"
          className="h-11 shrink-0 cursor-pointer rounded-full border-(--app-divider) bg-white px-4 text-(--app-text) hover:bg-(--app-sidebar) sm:h-9"
          onClick={() => onPick(prompt)}
        >
          {prompt}
        </Button>
      ))}
    </div>
  );
}
