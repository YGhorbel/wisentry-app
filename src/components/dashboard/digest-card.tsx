"use client";

import Link from "next/link";
import { NoEvidenceCard } from "@/components/app/states";
import { buttonVariants } from "@/components/shadcn/button";
import { cn } from "@/lib/utils";
import type { MonitorAlertList } from "@/lib/dashboard/monitor";
import { SAMPLE_MONITOR_AS_OF, sampleMonitorAlerts, shortDay, weeklyDigest } from "@/lib/dashboard/monitor-view";
import type { MonitorAlertsView, Sourced } from "@/lib/dashboard/source/types";
import { ChangeEvidence } from "./change-evidence";
import { SourcedState } from "./sourced-state";

type Props = {
  /** Defaults to the sample alerts. `undefined` is not loading here: pass a value or use the default. Live alerts (A6) carry the server's `today`. */
  value?: Sourced<MonitorAlertList | MonitorAlertsView>;
  /** The last day of the 7-day window. Defaults to the live `today`, else the sample day. */
  refDay?: string;
};

const PENDING = { no_data: { title: "No data yet", hint: "Changes show up here once monitoring has run for your project." } };
const WATCHES = { label: "Manage watches", href: "/dashboard/settings/competitors" };

/** "This week: N changes", from the monitor alerts. One card on top of the board. Reading only. */
export function DigestCard({ value, refDay }: Props) {
  const source = value ?? sampleMonitorAlerts();
  return (
    <section aria-labelledby="digest-heading" className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4">
      {source.status !== "ok" ? (
        <h2 id="digest-heading" className="text-base font-semibold">
          This week
        </h2>
      ) : null}
      <SourcedState value={source} emptyTitles={PENDING} emptyActions={{ no_data: WATCHES }}>
        {(data) => {
          const liveToday = (data as Partial<MonitorAlertsView>).today;
          const digest = weeklyDigest(data.alerts, refDay ?? liveToday ?? SAMPLE_MONITOR_AS_OF);
          return (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="digest-heading" className="text-base font-semibold">
                  This week: {digest.count} {digest.count === 1 ? "change" : "changes"}
                </h2>
                <Link href="/dashboard/settings/competitors" data-slot="button" className={cn(buttonVariants({ variant: "outline" }), "min-h-11")}>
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
                        {line.detail ? <span className="text-(--app-text-muted)">, {line.detail}</span> : null}
                        <span className="text-(--app-text-muted)"> · {shortDay(line.day)}</span>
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
