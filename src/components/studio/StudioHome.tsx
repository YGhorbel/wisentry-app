"use client";

import { useRef, useState } from "react";
import { Composer } from "./Composer";
import { ProjectPluginsTray } from "./ProjectPluginsTray";
import { PromptChips } from "./PromptChips";

/** Studio home. v1 has no agent behind it, so sending shows a fixed sample notice and makes no network call. */
export function StudioHome({ initialValue = "" }: { initialValue?: string }) {
  const [value, setValue] = useState(initialValue);
  const [notice, setNotice] = useState<string | null>(null);
  const boxRef = useRef<HTMLTextAreaElement>(null);

  return (
    <div className="mx-auto flex min-h-[calc(100dvh-8rem)] w-full max-w-3xl flex-col justify-center gap-5 px-4 py-8">
      <h1 className="text-center text-3xl sm:text-4xl">What do you want to know?</h1>
      <Composer
        ref={boxRef}
        value={value}
        onChange={(next) => {
          setValue(next);
          setNotice(null);
        }}
        onSubmit={() => setNotice("[SAMPLE] Playground replies are not connected yet.")}
      />
      <ProjectPluginsTray />
      <PromptChips
        onPick={(prompt) => {
          setValue(prompt);
          setNotice(null);
          boxRef.current?.focus();
        }}
      />
      {notice ? (
        <p role="status" className="text-sm text-[#4a5878]">
          {notice}
        </p>
      ) : null}
      <p className="text-sm text-[#4a5878]">Sample data. Connect real data in Plugins.</p>
    </div>
  );
}
