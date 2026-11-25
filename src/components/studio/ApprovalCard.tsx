"use client";

import { useId } from "react";
import { Button } from "@/components/shadcn/button";

/** Fixed copy per tool id. An unknown tool gets the generic question: its name, input and reason are never shown. */
const COPY: Readonly<Record<string, { title: string; approve: string }>> = {
  request_capability: { title: "Ask the team to add this?", approve: "Send to the team" },
};
const FALLBACK = { title: "Allow this step?", approve: "Allow" };

type Props = { toolName: string; onApprove: () => void; onDeny: () => void; disabled?: boolean };

/** A tool call waiting for the founder's yes or no (founder chat step 4). */
export function ApprovalCard({ toolName, onApprove, onDeny, disabled }: Props) {
  const titleId = useId();
  const copy = Object.hasOwn(COPY, toolName) ? COPY[toolName]! : FALLBACK;
  return (
    <div
      role="group"
      aria-labelledby={titleId}
      className="mt-2 flex min-w-0 flex-col gap-3 rounded-xl border border-(--app-divider) bg-(--app-canvas) p-3 text-sm"
    >
      <p id={titleId} className="break-words font-medium text-(--app-heading)">
        {copy.title}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" onClick={onApprove} disabled={disabled} className="min-h-11 sm:min-h-9">
          {copy.approve}
        </Button>
        <Button type="button" variant="outline" onClick={onDeny} disabled={disabled} className="min-h-11 sm:min-h-9">
          Not now
        </Button>
      </div>
    </div>
  );
}
