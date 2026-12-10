"use client";

import Link from "next/link";
import { NoEvidenceCard } from "@/components/app/states";
import { SAMPLE_PAGE_WATCHES } from "@/lib/dashboard/gtm-data";
import type { MonitorAlertList } from "@/lib/dashboard/monitor";
import {
  CHANGES_MAX,
  SAMPLE_ENTITY_NAMES,
  WATCH_CAP_PLACEHOLDER,
  competitorChanges,
  sampleMonitorAlerts,
  shortDay,
  watchPath,
} from "@/lib/dashboard/monitor-view";
import type { PageWatchRow, Sourced } from "@/lib/dashboard/source/types";
import { ChangeEvidence } from "./change-evidence";
import { SourcedState } from "./sourced-state";

type Props = {
  /** Defaults to the sample alerts. */
  alerts?: Sourced<MonitorAlertList>;
  watches?: PageWatchRow[];
  names?: Record<string, string>;
};

/**
 * Board widget: the latest page changes on watched competitor pages (`competitor_event` alerts).
 * This is the one widget for both "Competitor changes" and "Page changes".
 */
export function CompetitorChangesWidget({ alerts, watches = SAMPLE_PAGE_WATCHES.watches, names = SAMPLE_ENTITY_NAMES }: Props) {
  const source = alerts ?? sampleMonitorAlerts();
  const byId = new Map(watches.map((w) => [w.id, w]));
  return (
    <div className="flex h-full min-h-0 min-w-0 flex-col gap-2 overflow-hidden text-sm">
      <SourcedState value={source}>
        {(data) => {
          const changes = competitorChanges(data.alerts, CHANGES_MAX);
          return (
            <>
              <p className="text-xs text-(--app-text-muted)">
                {watches.length} of {WATCH_CAP_PLACEHOLDER} pages watched
              </p>
              {changes.length === 0 ? (
                <NoEvidenceCard title="No changes yet" hint="A change shows here after a watched competitor page changes." />
              ) : (
                <ul className="flex min-h-0 flex-col gap-2">
                  {changes.map((c) => {
                    const w = c.watchId ? byId.get(c.watchId) : undefined;
                    return (
                      <li key={c.id} className="flex min-w-0 flex-col gap-0.5">
                        <span className="break-words">
                          <span className="font-medium">{(c.entityId && names[c.entityId]) || "Not matched yet"}</span>
                          {w ? <span className="text-(--app-text-muted)"> · {watchPath(w.url)}</span> : null}
                          <span className="text-(--app-text-muted)"> · </span>
                          <span>{shortDay(c.day)}</span>
                        </span>
                        <ChangeEvidence ids={c.evidenceIds} />
                      </li>
                    );
                  })}
                </ul>
              )}
              <Link href="/dashboard/settings/competitors" className="text-xs font-medium text-(--app-link) hover:underline">
                Manage watches
              </Link>
            </>
          );
        }}
      </SourcedState>
    </div>
  );
}
