"use client";

import { IconInfoCircle } from "@tabler/icons-react";
import { useMemo } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/shadcn/tooltip";
import { companyColor } from "@/lib/dashboard/data";
import { shareOfVoiceEntries, shareSlices } from "@/lib/dashboard/share-of-voice";
import type { MentionsView } from "@/lib/dashboard/source/types";
import { FilterBar, Mark, PageHeader, Panel, TrendChart } from "./chrome";
import { RingChart } from "./ring-chart";
import { useDashFilters } from "./shell";

const TIPS = {
  mentions: "Number of runs in which this brand was mentioned in the AI answer.",
  share: "This brand's share of all brand + competitor mentions.",
  prompts: "Number of distinct prompts this brand appeared in.",
};

const percent = (value: number) => `${Math.round(value * 100)}%`;

function ColHead({ label, tip, right }: { label: string; tip: string; right?: boolean }) {
  return (
    <span className={right ? "inline-flex items-center justify-end gap-1" : "inline-flex items-center gap-1"}>
      {label}
      <Tooltip>
        <TooltipTrigger render={<IconInfoCircle className="size-3 cursor-help" aria-label={`About ${label}`} />} />
        <TooltipContent className="max-w-xs text-sm font-normal">{tip}</TooltipContent>
      </Tooltip>
    </span>
  );
}

export function ShareView({
  embedded = false,
  isSample = true,
  live,
}: {
  embedded?: boolean;
  /** Defaults to true so the SAMPLE label is never lost. */
  isSample?: boolean;
  promptId?: string | null;
  /** Live entries and trend from the server load. Without it the view draws the sample for the chosen filters. */
  live?: Pick<MentionsView, "share" | "snapshot">;
}) {
  const { model, range } = useDashFilters();
  const { entries, data } = useMemo(
    () => (live ? { entries: live.share.entries, data: live.snapshot } : shareOfVoiceEntries(range, model)),
    [live, model, range],
  );
  const slices = useMemo(() => shareSlices(entries), [entries]);
  const brand = entries.find((entry) => entry.isBrand);
  const max = entries[0]?.mentions ?? 0;
  const trend = [...data.companies].sort((a, b) => b.totals.share - a.totals.share).slice(0, 4);

  return (
    <>
      {!embedded ? (
        <PageHeader
          title="Share of Voice"
          subtitle="How often AI engines mention you versus your competitors."
          info={`Share of voice is each company's share of mentions of the tracked set, counted per run.${isSample ? " Sample data." : ""}`}
        >
          <FilterBar />
        </PageHeader>
      ) : null}
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
        <Panel title="Share of Voice">
          <div className="h-56 min-h-0">
            <RingChart slices={slices} center={brand ? percent(brand.share) : "—"} />
          </div>
        </Panel>
        <Panel title="Share of Voice Trends">
          <div className="h-56 min-h-0">
            <TrendChart
              dates={data.dates}
              format={percent}
              series={trend.map((company) => ({
                name: company.name,
                color: companyColor(company.name),
                values: company.series.share,
                isBrand: company.isBrand,
              }))}
            />
          </div>
        </Panel>
      </div>
      <Panel title="Share of Voice Leaderboard">
        <table className="w-full table-fixed text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="w-8 py-2 font-medium">#</th>
              <th className="py-2 font-medium">Brand</th>
              <th className="hidden w-28 py-2 text-right font-medium sm:table-cell">
                <ColHead label="Mentions" tip={TIPS.mentions} right />
              </th>
              <th className="w-28 py-2 font-medium sm:w-[34%]">
                <ColHead label="Share" tip={TIPS.share} />
              </th>
              <th className="hidden w-24 py-2 text-right font-medium sm:table-cell">
                <ColHead label="Prompts" tip={TIPS.prompts} right />
              </th>
            </tr>
          </thead>
          <tbody>
            {entries.map((entry, index) => (
              <tr key={entry.name} className={entry.isBrand ? "border-t border-border bg-(--app-sidebar)" : "border-t border-border"}>
                <td className="py-2 tabular-nums text-muted-foreground">{index + 1}</td>
                <td className="py-2">
                  <span className="flex min-w-0 items-center gap-2">
                    <Mark name={entry.name} />
                    <span className="truncate font-medium">{entry.name}</span>
                    {entry.isBrand ? (
                      <Badge variant="secondary" className="text-xs">
                        You
                      </Badge>
                    ) : null}
                  </span>
                </td>
                <td className="hidden py-2 text-right tabular-nums sm:table-cell">{entry.mentions.toLocaleString()}</td>
                <td className="py-2">
                  <div className="flex items-center gap-2">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-(--app-sidebar) max-[380px]:hidden">
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${max > 0 ? (entry.mentions / max) * 100 : 0}%`,
                          background: companyColor(entry.name),
                        }}
                      />
                    </div>
                    <span className="w-10 shrink-0 text-right tabular-nums text-muted-foreground">
                      {percent(entry.share)}
                    </span>
                  </div>
                </td>
                <td className="hidden py-2 text-right tabular-nums text-muted-foreground sm:table-cell">
                  {entry.prompts}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Panel>
    </>
  );
}
