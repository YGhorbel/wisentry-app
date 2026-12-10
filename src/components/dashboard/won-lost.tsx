"use client";

import { NoEvidenceCard } from "@/components/app/states";
import { BRAND } from "@/lib/dashboard/data";
import type { Sourced } from "@/lib/dashboard/source/types";
import { sampleWonLost, type WonLostRowView, type WonLostView } from "@/lib/dashboard/won-lost";
import { CitationList, EngineLabel } from "./engine-answer";
import { SourcedState } from "./sourced-state";

const OUTCOME: Record<WonLostRowView["outcome"], { label: string; className: string }> = {
  won: { label: "Won", className: "bg-emerald-100 text-emerald-700" },
  lost: { label: "Lost", className: "bg-rose-100 text-rose-700" },
  none: { label: "Nobody named", className: "bg-(--app-sidebar) text-(--app-text-muted)" },
};

const list = (names: string[]) => names.join(", ");

/** What changed since the previous answer to the same question on the same engine. */
function changeLine(r: WonLostRowView): string {
  const parts: string[] = [];
  if (r.brandChange === "started") parts.push("You started being named");
  if (r.brandChange === "stopped") parts.push("You stopped being named");
  if (r.competitorsStarted.length) parts.push(`${list(r.competitorsStarted)} started being named`);
  if (r.competitorsStopped.length) parts.push(`${list(r.competitorsStopped)} stopped being named`);
  if (parts.length) return parts.join(". ") + ".";
  return r.brandChange === "first" ? "First answer for this question." : "No change since the last run.";
}

const sampleValue = (): Sourced<WonLostView> => ({ status: "ok", mode: "sample", isSample: true, asOf: BRAND.lastUpdatedAt, data: sampleWonLost("all") });

/**
 * Board widget (#177): per tracked question, did AI name you (won) or a competitor and not you (lost), what changed since the
 * last run, and the answer as evidence. Every answer shows its engine "via the API"; citations are links (H34b).
 */
export function WonLostWidget({ value }: { value?: Sourced<WonLostView> }) {
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-2 overflow-auto text-sm">
      <SourcedState value={value ?? sampleValue()}>
        {({ rows, totals }) =>
          rows.length === 0 ? (
            <NoEvidenceCard title="No judged answers yet" hint="A question shows here after an engine answer to it is judged." />
          ) : (
            <>
              <p className="text-xs text-(--app-text-muted)">
                {totals.won} won · {totals.lost} lost · {totals.none} with nobody named, of {totals.questions}
              </p>
              <ul aria-label="Won and lost questions" className="flex min-h-0 flex-col gap-3">
                {rows.map((r) => (
                  <li key={r.evidence.answerId} className="flex min-w-0 flex-col gap-1">
                    <span className="flex min-w-0 flex-wrap items-center gap-2">
                      <span className={`shrink-0 rounded px-1.5 py-0.5 text-xs font-medium ${OUTCOME[r.outcome].className}`}>
                        {OUTCOME[r.outcome].label}
                      </span>
                      <span className="min-w-0 break-words font-medium">{r.prompt}</span>
                    </span>
                    <span className="break-words text-(--app-text-muted)">{changeLine(r)}</span>
                    <span className="flex flex-wrap items-center gap-2 text-xs text-(--app-text-muted)">
                      <EngineLabel model={r.model} />
                      <time dateTime={r.evidence.when} className="font-mono">{r.evidence.when.slice(0, 10)}</time>
                    </span>
                    <blockquote className="break-words border-l-2 border-(--app-divider) pl-2 text-xs">{r.evidence.snippet}</blockquote>
                    <CitationList citations={r.evidence.citations} className="mt-1" />
                  </li>
                ))}
              </ul>
            </>
          )
        }
      </SourcedState>
    </div>
  );
}
