"use client";

import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";
import { formatRunSeconds, runFooterLine, type RunRow } from "@/lib/studio";

/** Timed step list for one run. Shared by the inline footer and the Runs page. */
export function RunSteps({ run, id }: { run: RunRow; id: string }) {
  return (
    <ol id={id} className="m-0 flex list-none flex-col gap-1 p-0 pt-2 text-sm text-[#4a5878]">
      {run.steps.map((s, i) => (
        <li key={`${s.name}-${i}`} className="flex justify-between gap-3">
          <span className="min-w-0 break-words">
            {i + 1}. {s.name}
          </span>
          <span className="shrink-0 font-mono">{formatRunSeconds(s.ms)}</span>
        </li>
      ))}
    </ol>
  );
}

/** One line under an answer ("6 sources, $0.04, 41 s") that opens the step list. Text only, no write control. */
export function RunFooter({ run }: { run: RunRow }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="mt-2 text-sm text-[#4a5878]">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-6 items-center gap-1 rounded font-mono focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a6cff]"
      >
        <ChevronRightIcon aria-hidden className={`size-4 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        {runFooterLine(run)}
      </button>
      {open ? <RunSteps run={run} id={id} /> : null}
    </div>
  );
}
