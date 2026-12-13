"use client";

import { CheckCircle2Icon, CircleAlertIcon, CircleSlashIcon, TriangleAlertIcon } from "lucide-react";
import { useState, type ComponentType } from "react";
import { SAMPLE_AI_ACCESS } from "@/lib/dashboard/gtm-data";
import { shortDay } from "@/lib/dashboard/monitor-view";
import type { AiAccessView, AiBotPurpose, AiBotRow, AiLlmsResult, Sourced } from "@/lib/dashboard/source/types";
import { SourcedState } from "./sourced-state";

type IconType = ComponentType<{ className?: string; "aria-hidden"?: boolean }>;

const STATE: Record<AiBotRow["state"], { label: string; Icon: IconType }> = {
  allowed: { label: "Allowed", Icon: CheckCircle2Icon },
  blocked: { label: "Blocked", Icon: CircleSlashIcon },
  partial: { label: "Partial", Icon: CircleAlertIcon },
};

const PURPOSE: Record<AiBotPurpose, string> = {
  training: "Training",
  search: "Search",
  "user-fetch": "User fetch",
  other: "Other",
};

const ROBOTS: Record<AiAccessView["robots"], string> = { found: "Found", missing: "Missing", unknown: "Could not be read" };

function llmsText(llms: AiLlmsResult): string {
  switch (llms.state) {
    case "present": {
      const parts: string[] = [];
      if (typeof llms.bytes === "number") parts.push(`${(llms.bytes / 1000).toFixed(1)} kB`);
      if (llms.hasH1) parts.push("has heading");
      return parts.length ? `Present (${parts.join(", ")})` : "Present";
    }
    case "missing":
      return "Missing";
    case "blocked":
      return "Blocked";
    default:
      return "Could not be read";
  }
}

function host(origin: string): string {
  try {
    return new URL(origin).host;
  } catch {
    return origin;
  }
}

function daysSeen(data: AiAccessView, bot: string): string {
  if (!data.evidence || data.evidence.noLogData) return "No log data";
  const n = data.evidence.bots.find((b) => b.bot === bot)?.daysSeen ?? 0;
  return `${n} ${n === 1 ? "day" : "days"}`;
}

const SELECT = "min-h-11 rounded-md border border-(--app-border-input) bg-white px-2 text-sm text-(--app-text)";
const CELL = "px-3 py-2 align-top max-md:flex max-md:items-baseline max-md:justify-between max-md:gap-3 max-md:px-0 max-md:py-1 max-md:before:shrink-0 max-md:before:text-xs max-md:before:text-(--app-text-muted) max-md:before:content-[attr(data-label)]";

function Rows({ data }: { data: AiAccessView }) {
  const [purpose, setPurpose] = useState<"all" | AiBotPurpose>("all");
  const [blockedOnly, setBlockedOnly] = useState(false);
  const shown = data.bots.filter(
    (b) => (purpose === "all" || b.purpose === purpose) && (!blockedOnly || b.state === "blocked"),
  );
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          Purpose
          <select className={SELECT} value={purpose} onChange={(e) => setPurpose(e.target.value as "all" | AiBotPurpose)}>
            <option value="all">All purposes</option>
            {(Object.keys(PURPOSE) as AiBotPurpose[]).map((p) => (
              <option key={p} value={p}>{PURPOSE[p]}</option>
            ))}
          </select>
        </label>
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" className="size-4" checked={blockedOnly} onChange={(e) => setBlockedOnly(e.target.checked)} />
          Blocked only
        </label>
        <p data-testid="ai-access-count" aria-live="polite" className="text-sm text-(--app-text-muted)">
          Showing {shown.length} of {data.bots.length} bots
        </p>
      </div>
      {shown.length === 0 ? (
        <p className="mt-3 text-sm">No bots match these filters.</p>
      ) : (
        <table className="mt-3 w-full max-w-full text-left text-sm max-md:block">
          <caption className="sr-only">AI crawler access for {host(data.origin)}</caption>
          <thead className="max-md:sr-only">
            <tr className="border-b border-(--app-divider) text-xs text-(--app-text-muted)">
              {["Bot", "Vendor", "Purpose", "Access", "Pages blocked", "Seen in logs"].map((h) => (
                <th key={h} scope="col" className="px-3 py-2 font-medium">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="max-md:block">
            {shown.map((b) => {
              const { label, Icon } = STATE[b.state];
              const crawling = data.evidence?.bots.find((e) => e.bot === b.bot)?.blockedButCrawling === true;
              return (
                <tr key={b.bot} className="border-b border-(--app-divider) max-md:mb-3 max-md:block max-md:rounded-lg max-md:border max-md:p-3">
                  <th scope="row" className={`${CELL} font-medium`} data-label="Bot">{b.bot}</th>
                  <td className={CELL} data-label="Vendor">{b.vendor}</td>
                  <td className={CELL} data-label="Purpose">{PURPOSE[b.purpose]}</td>
                  <td className={CELL} data-label="Access">
                    <span className="inline-flex items-center gap-1.5">
                      <Icon aria-hidden className="size-4 shrink-0 text-(--app-text-muted)" />
                      <span>{label}</span>
                    </span>
                  </td>
                  <td className={CELL} data-label="Pages blocked">{b.pagesBlocked} of {b.pagesChecked}</td>
                  <td className={CELL} data-label="Seen in logs">
                    <span className="flex flex-col gap-1">
                      <span>{daysSeen(data, b.bot)}</span>
                      {crawling ? (
                        <span className="inline-flex items-center gap-1 text-xs font-medium text-(--app-text)">
                          <TriangleAlertIcon aria-hidden className="size-3.5 shrink-0" />
                          <span>Blocked, but seen crawling</span>
                        </span>
                      ) : null}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </>
  );
}

function Audit({ data }: { data: AiAccessView }) {
  return (
    <div className="min-w-0 max-w-full">
      <h2 className="break-words text-base font-semibold">Can AI crawlers read {host(data.origin)}?</h2>
      <p className="mt-1 text-xs text-(--app-text-muted)">Checked {shortDay(data.finishedAt)}</p>
      <p className="mt-2 flex flex-wrap gap-x-6 gap-y-1 text-sm">
        <span>robots.txt: {ROBOTS[data.robots]}</span>
        <span>llms.txt: {llmsText(data.llms)}</span>
      </p>
      {data.robots === "unknown" ? (
        <p role="alert" className="mt-3 rounded-lg border border-(--app-divider) bg-(--app-canvas) p-3 text-sm">
          We could not read robots.txt, so we cannot tell what AI crawlers can access.
        </p>
      ) : (
        <>
          {data.robots === "missing" ? (
            <p className="mt-3 rounded-lg border border-(--app-divider) bg-(--app-canvas) p-3 text-sm">
              No robots.txt found. Crawlers are allowed by default.
            </p>
          ) : null}
          <Rows data={data} />
        </>
      )}
    </div>
  );
}

type Props = {
  /** Omit for the sample audit; `undefined` means still loading. */
  value?: Sourced<AiAccessView>;
  onRetry?: () => void;
};

const SAMPLE_VALUE: Sourced<AiAccessView> = {
  status: "ok", mode: "sample", isSample: true, asOf: SAMPLE_AI_ACCESS.finishedAt, data: SAMPLE_AI_ACCESS,
};

/** SEO > AI access: a read-only audit of what AI crawlers can reach on the user's own site. */
export function AiAccessTab(props: Props) {
  // An explicit `value={undefined}` means loading; omitting the prop shows the sample.
  const value = "value" in props ? props.value : SAMPLE_VALUE;
  const { onRetry } = props;
  return (
    <section aria-label="AI access" className="min-w-0 max-w-full rounded-xl border border-slate-200 bg-white p-4">
      <SourcedState
        value={value}
        onRetry={onRetry}
        emptyActions={{ no_data: { label: "Add your site in Settings", href: "/dashboard/settings/brand" } }}
      >
        {(data) => <Audit data={data} />}
      </SourcedState>
    </section>
  );
}
