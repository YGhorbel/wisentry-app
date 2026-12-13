import { EngineLabel } from "@/components/dashboard/engine-answer";
import type { WhatChanged as Changes } from "@/lib/studio/visualise";

const list = (names: string[]) => names.join(", ");

/** One line per change: who started or stopped being named. */
function summary(c: Changes[number]): string {
  const parts: string[] = [];
  if (c.brand === "started") parts.push("You started being named");
  if (c.brand === "stopped") parts.push("You stopped being named");
  if (c.competitorsStarted.length) parts.push(`${list(c.competitorsStarted)} started being named`);
  if (c.competitorsStopped.length) parts.push(`${list(c.competitorsStopped)} stopped being named`);
  return parts.join(". ");
}

/**
 * "What changed?" under the visibility and share panels (#177): per tracked question, where AI started or stopped naming you or a
 * competitor, with the answer's engine (always "via the API") and time. Nothing to show draws nothing.
 */
export function WhatChanged({ changes }: { changes: Changes | undefined }) {
  if (!changes || changes.length === 0) return null;
  return (
    <section aria-label="What changed" className="flex min-w-0 flex-col gap-2 border-t border-(--app-divider) pt-3">
      <h3 className="text-sm font-semibold text-(--app-heading)">What changed</h3>
      <ul className="flex flex-col gap-3">
        {changes.map((c) => (
          <li key={c.answerId} className="min-w-0 text-sm">
            <p className="break-words font-medium">{c.prompt}</p>
            <p className="break-words text-(--app-text-muted)">{summary(c)}.</p>
            <p className="flex flex-wrap items-center gap-2 text-xs text-(--app-text-muted)">
              <EngineLabel model={c.model} />
              <time dateTime={c.when} className="font-mono">{c.when.slice(0, 10)}</time>
            </p>
          </li>
        ))}
      </ul>
    </section>
  );
}
