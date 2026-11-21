"use client";

import { CircleDashedIcon, SearchXIcon } from "lucide-react";
import { useId, useState, type ReactNode } from "react";
import { Button } from "@/components/shadcn/button";

/** "2 of 3 claims verified". Muted, neutral, never red. Renders nothing when everything is verified. */
export function PartialEvidenceLine({ verified, total }: { verified: number; total: number }) {
  if (total <= 0 || verified >= total) return null;
  return (
    <p className="mt-2 flex items-center gap-1.5 text-xs text-[#4a5878]">
      <CircleDashedIcon aria-hidden className="size-3.5 shrink-0" />
      <span>
        {verified} of {total} {total === 1 ? "claim" : "claims"} verified
      </span>
    </p>
  );
}

/** A sentence with no supporting quote: dashed underline, and a "No quote yet" note on press. */
export function UnverifiedClaim({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const noteId = useId();
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={noteId}
        onClick={() => setOpen((v) => !v)}
        className="cursor-pointer break-words bg-transparent p-0 text-left underline decoration-dashed decoration-[#4a5878] underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a6cff]"
      >
        {children}
      </button>
      <span id={noteId} hidden={!open} className="ml-2 text-xs text-[#4a5878]">
        {open ? "No quote yet" : null}
      </span>
    </>
  );
}

type NoEvidenceProps = {
  title?: string;
  /** What is missing and what would fix it. */
  hint?: string;
  onSearchMore?: () => void;
  onSaveScheduled?: () => void;
};

/** First-class "No evidence" state. Says what is missing; never fills the gap with a guess. */
export function NoEvidenceCard({
  title = "I could not find verified evidence for this",
  hint,
  onSearchMore,
  onSaveScheduled,
}: NoEvidenceProps) {
  return (
    <div
      role="status"
      className="mt-2 flex min-w-0 max-w-full flex-col gap-3 rounded-xl border border-dashed border-[#9fb6d9] bg-[#f8fbff] p-4 text-sm text-[#1b2540]"
    >
      <div className="flex items-start gap-2">
        <SearchXIcon aria-hidden className="mt-0.5 size-5 shrink-0 text-[#4a5878]" />
        <div className="min-w-0">
          <p className="break-words font-medium">{title}</p>
          {hint ? <p className="mt-1 break-words text-[#4a5878]">{hint}</p> : null}
        </div>
      </div>
      {onSearchMore || onSaveScheduled ? (
        <div className="flex flex-wrap gap-2">
          {onSearchMore ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={onSearchMore}>
              Search more sources
            </Button>
          ) : null}
          {onSaveScheduled ? (
            <Button type="button" variant="outline" className="min-h-11" onClick={onSaveScheduled}>
              Save as scheduled question
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
