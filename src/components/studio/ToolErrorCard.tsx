"use client";

import { ErrorState } from "@/components/app/states";

/** Fixed labels per tool id. An unknown tool reads as "A step": its name is never shown. */
const TOOL_LABELS: Readonly<Record<string, string>> = {
  visualise: "Building the chart",
  request_capability: "Sending to the team",
  answer: "Checking the answer",
};

type Props = { toolName: string; onRetry?: () => void };

/** A tool call that failed (founder chat step 4). Fixed copy only: never the error text, the input or the tool's own name. */
export function ToolErrorCard({ toolName, onRetry }: Props) {
  const label = Object.hasOwn(TOOL_LABELS, toolName) ? TOOL_LABELS[toolName] : "A step";
  return <ErrorState message={`${label} did not finish. The answer below leaves it out.`} onRetry={onRetry} />;
}
