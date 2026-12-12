"use client";

import Link from "next/link";
import { useState } from "react";
import { SAMPLE_PROMPT_RESEARCH } from "@/lib/dashboard/gtm-data";
import { shortDay } from "@/lib/dashboard/monitor-view";
import type { PromptOrigin, PromptResearchView, Sourced } from "@/lib/dashboard/source/types";
import { SourcedState } from "./sourced-state";

const ORIGIN: Record<PromptOrigin, string> = {
  brief: "Brief",
  user: "You",
  suggested: "Suggested",
  search_console: "Search Console",
};

const SETTINGS_PROMPTS = "/dashboard/settings/prompts";
const SELECT = "min-h-11 rounded-md border border-(--app-border-input) bg-white px-2 text-sm text-(--app-text)";
const CELL =
  "px-3 py-2 align-top max-md:flex max-md:items-baseline max-md:justify-between max-md:gap-3 max-md:px-0 max-md:py-1 max-md:before:shrink-0 max-md:before:text-xs max-md:before:text-(--app-text-muted) max-md:before:content-[attr(data-label)]";

function Rows({ data, asOf }: { data: PromptResearchView; asOf: string }) {
  const [source, setSource] = useState<"all" | PromptOrigin>("all");
  const shown = data.ranked.filter((r) => source === "all" || r.source === source);
  const noSignalAtAll = data.ranked.length > 0 && data.ranked.every((r) => r.signal === "none");
  return (
    <div className="min-w-0 max-w-full">
      <h2 className="break-words text-base font-semibold">Questions worth tracking, ranked by Search Console signal</h2>
      <p className="mt-1 text-xs text-(--app-text-muted)">
        Last pull: {shortDay(asOf)}
        {data.pullId ? <span className="sr-only"> (pull recorded)</span> : null}
      </p>
      {noSignalAtAll ? (
        <p className="mt-3 rounded-lg border border-(--app-divider) bg-(--app-canvas) p-3 text-sm">
          These come from your brief only. They have no Search Console signal yet.
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          Show
          <select className={SELECT} value={source} onChange={(e) => setSource(e.target.value as "all" | PromptOrigin)}>
            <option value="all">All</option>
            {(Object.keys(ORIGIN) as PromptOrigin[]).map((o) => (
              <option key={o} value={o}>{ORIGIN[o]}</option>
            ))}
          </select>
        </label>
        <p data-testid="prompt-research-count" aria-live="polite" className="text-sm text-(--app-text-muted)">
          Showing {shown.length} of {data.ranked.length} prompts
        </p>
      </div>
      {shown.length === 0 ? (
        <p className="mt-3 text-sm">No prompts match this filter.</p>
      ) : (
        <table className="mt-3 w-full max-w-full text-left text-sm max-md:block">
          <caption className="sr-only">Prompt research, ranked</caption>
          <thead className="max-md:sr-only">
            <tr className="border-b border-(--app-divider) text-xs text-(--app-text-muted)">
              {[
                ["#", ""],
                ["Prompt", ""],
                ["From", ""],
                ["Impressions", "text-right"],
                ["Clicks", "text-right"],
                ["Tracked", ""],
              ].map(([h, align]) => (
                <th key={h} scope="col" className={`px-3 py-2 font-medium ${align}`}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="max-md:block">
            {shown.map((r) => {
              const none = r.signal === "none";
              return (
                <tr key={r.promptId} className="border-b border-(--app-divider) max-md:mb-3 max-md:block max-md:rounded-lg max-md:border max-md:p-3">
                  <td className={`${CELL} tabular-nums`} data-label="Rank">{r.rank}</td>
                  <th scope="row" className={`${CELL} min-w-0 break-words font-medium`} data-label="Prompt">
                    <span title={r.text} className="line-clamp-2">{r.text}</span>
                  </th>
                  <td className={CELL} data-label="From">
                    <span className="inline-flex rounded-full border border-(--app-divider) px-2 py-0.5 text-xs">{ORIGIN[r.source]}</span>
                  </td>
                  <td className={`${CELL} md:text-right tabular-nums`} data-label="Impressions">
                    {none ? "-" : r.impressions.toLocaleString("en-US")}
                  </td>
                  <td className={`${CELL} md:text-right tabular-nums`} data-label="Clicks">
                    {none ? "-" : r.clicks.toLocaleString("en-US")}
                  </td>
                  <td className={CELL} data-label="Tracked">
                    <span className="flex flex-col gap-1">
                      <span className="inline-flex items-center gap-2">
                        <span>{r.enabled ? "On" : "Off"}</span>
                        <Link
                          href={SETTINGS_PROMPTS}
                          aria-label={`Open in Settings: ${r.text}`}
                          className="inline-flex min-h-11 min-w-11 items-center justify-center text-(--app-text-muted) hover:underline"
                        >
                          <span aria-hidden>&gt;</span>
                        </Link>
                      </span>
                      {none ? <span className="text-xs text-(--app-text-muted)">No Search Console signal</span> : null}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

type Props = {
  /** Omit for the sample list; `undefined` means still loading. */
  value?: Sourced<PromptResearchView>;
  onRetry?: () => void;
};

const SAMPLE_VALUE: Sourced<PromptResearchView> = {
  status: "ok", mode: "sample", isSample: true, asOf: "2026-11-17T08:00:00.000Z", data: SAMPLE_PROMPT_RESEARCH,
};

/** Searches > Prompt research: a read-only ranking. Tracking is changed in Settings > Prompts. */
export function PromptResearchTab(props: Props) {
  // An explicit `value={undefined}` means loading; omitting the prop shows the sample.
  const value = "value" in props ? props.value : SAMPLE_VALUE;
  const { onRetry } = props;
  const emptyNoData = value?.status === "empty" && value.reason === "no_data";
  return (
    <section aria-label="Prompt research" className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4">
      <SourcedState
        value={value}
        onRetry={onRetry}
        emptyActions={{ no_data: { label: "Review your prompts", href: SETTINGS_PROMPTS } }}
        emptyTitles={{ no_data: { title: "Nothing pulled yet", hint: "Connect Search Console to rank your questions." } }}
      >
        {(data) => <Rows data={data} asOf={value && value.status === "ok" ? value.asOf : ""} />}
      </SourcedState>
      {emptyNoData ? (
        <p className="mt-3 text-sm text-(--app-text-muted)">
          [PLACEHOLDER: Search Console connect path, plugins page in Studio, confirm link target]
        </p>
      ) : null}
    </section>
  );
}
