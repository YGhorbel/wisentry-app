"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { groupsFor, starterPromptsFor } from "@/lib/studio/classes";
import { NEW_PLAYGROUND } from "@/lib/studio/sample";
import { useClassView } from "./class-view";
import { Composer } from "./Composer";
import { PlaygroundView } from "./PlaygroundView";
import { ProjectPluginsTray } from "./ProjectPluginsTray";
import { PromptChips } from "./PromptChips";
import { SampleBadge } from "@/components/app/states";

/**
 * Studio home. Sending opens a new in-memory playground that asks the v0 ask route (H28); the question is kept in state only.
 * The playground replaces the home, so the page still has exactly one h1.
 */
export function StudioHome({ initialValue = "" }: { initialValue?: string }) {
  const [value, setValue] = useState(initialValue);
  const [asked, setAsked] = useState<string | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const view = useClassView(); // C5: chips and groups the project's class allows; null filters nothing

  if (asked !== null) return <PlaygroundView playground={NEW_PLAYGROUND} firstQuestion={asked} />;

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-8rem)] w-full min-w-0 max-w-3xl flex-col justify-center gap-5 px-4 py-8">
      <h1 className="text-center text-3xl sm:text-4xl">What do you want to know?</h1>
      <Composer ref={boxRef} value={value} onChange={setValue} onSubmit={(text) => setAsked(text)} />
      <ProjectPluginsTray />
      <PromptChips
        prompts={starterPromptsFor(view)}
        onPick={(prompt) => {
          setValue(prompt);
          boxRef.current?.focus();
        }}
      />
      <nav aria-label="You can also ask" className="flex min-w-0 flex-wrap items-baseline gap-x-4 gap-y-2 text-sm">
        <span className="text-(--app-text-muted)">You can also ask:</span>
        {groupsFor(view).map((g) => (
          <Link
            key={g.intentId}
            href={`/studio?intent=${g.intentId}`}
            className="inline-flex min-h-11 items-center break-words text-(--app-link) underline underline-offset-4 sm:min-h-8"
          >
            {g.label}
          </Link>
        ))}
      </nav>
      <div className="flex flex-wrap items-center gap-2">
        <SampleBadge />
        <p className="text-sm text-(--app-text-muted)">Sample data. Connect real data in Plugins.</p>
      </div>
    </div>
  );
}
