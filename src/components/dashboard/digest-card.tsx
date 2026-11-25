"use client";

import Link from "next/link";
import { NoEvidenceCard } from "@/components/studio/AnswerStates";
import { buttonVariants } from "@/components/shadcn/button";
import type { MonitorAlertList } from "@/lib/dashboard/monitor";
import { SAMPLE_MONITOR_AS_OF, sampleMonitorAlerts, shortDay, weeklyDigest } from "@/lib/dashboard/monitor-view";
import type { Sourced } from "@/lib/dashboard/source/types";
import { ChangeEvidence } from "./change-evidence";
import { SourcedState } from "./sourced-state";

type Props = {
  /** Defaults to the sample alerts. `undefined` is not loading here: pass a value or use the default. */
  value?: Sourced<MonitorAlertList>;
  /** The last day of the 7-day window. Defaults to the sample day. */
  refDay?: string;
};

/** "This week: N changes", from the monitor alerts. One card on top of the board. Reading only. */
export function DigestCard({ value, refDay = SAMPLE_MONITOR_AS_OF }: Props) {
  const source = value ?? sampleMonitorAlerts();
  return (
    <section aria-labelledby="digest-heading" className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4">
      <SourcedState value={source}>
        {(data) => {
          const digest = weeklyDigest(data.alerts, refDay);
          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="digest-heading" className="text-base font-semibold">
                  This week: {digest.count} {digest.count === 1 ? "change" : "changes"}
                </h2>
                <Link href="/dashboard/settings/competitors" className={buttonVariants({ variant: "outline", className: "min-h-11" })}>
                  Manage watches
                </Link>
              </div>
              {digest.count === 0 ? (
                <NoEvidenceCard title="No changes this week" hint="Changes show up here when a topic, a competitor or your visibility moves." />
              ) : (
                <ul className="mt-3 flex flex-col gap-3">
                  {digest.lines.map((line) => (
                    <li key={line.id} className="flex min-w-0 flex-col gap-1 text-sm">
                      <span className="break-words">
                        <span className="font-medium">{line.text}</span>
                        {line.detail ? <span className="text-[#4a5878]">, {line.detail}</span> : null}
                        <span className="text-[#4a5878]"> · {shortDay(line.day)}</span>
                      </span>
                      <ChangeEvidence ids={line.evidenceIds} />
                    </li>
                  ))}
                </ul>
              )}
            </>
          );
        }}
      </SourcedState>
    </section>
  );
}
