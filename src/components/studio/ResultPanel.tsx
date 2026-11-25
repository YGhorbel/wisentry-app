"use client";

import { forwardRef, type KeyboardEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/shadcn/button";
import { ShareDataSchema, type PanelItem } from "@/lib/studio";
import { PinControl } from "./PinControl";
import { SampleBadge } from "./SampleBadge";

const SeriesSchema = z.strictObject({ series: z.array(z.strictObject({ name: z.string().min(1), value: z.number().min(0) })) });

type Bar = { name: string; value: number; label: string };

/** Strictly parses the widget payload. Returns null when it is not a shape this panel can draw. */
function bars(item: PanelItem): Bar[] | null {
  if (item.widgetId !== "share") return null;
  const slices = ShareDataSchema.safeParse(item.data);
  if (slices.success) return slices.data.slices.map((s) => ({ name: s.name, value: s.share, label: `${Math.round(s.share * 100)}%` }));
  const series = SeriesSchema.safeParse(item.data);
  if (series.success) {
    const max = Math.max(...series.data.series.map((s) => s.value), 1);
    return series.data.series.map((s) => ({ name: s.name, value: s.value / max, label: String(s.value) }));
  }
  return null;
}

function Widget({ item }: { item: PanelItem }) {
  const rows = bars(item);
  if (!rows) return <p role="status" className="text-sm text-[#4a5878]">This result cannot be drawn yet.</p>;
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.name} className="min-w-0">
          <div className="flex justify-between gap-2 text-sm">
            <span className="min-w-0 break-words">{r.name}</span>
            <span className="shrink-0 font-mono">{r.label}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-[#eef5ff]">
            <div className="h-2 rounded-full bg-[#0a6cff]" style={{ width: `${Math.min(100, Math.round(r.value * 100))}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The result itself: title, widget, source, last refresh, sample label and the actions that are not built yet. */
export function ResultBody({ item, titleId, back }: { item: PanelItem; titleId?: string; back?: React.ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-4 p-4">
      {back}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="min-w-0 break-words text-lg font-semibold text-[#00297a]">
          {item.title}
        </h2>
        {item.sample ? <SampleBadge /> : null}
      </div>
      <Widget item={item} />
      <p className="text-sm text-[#4a5878]">
        Source: {item.source.label}. Last refreshed{" "}
        <time dateTime={item.refreshedAt} className="font-mono">
          {item.refreshedAt.slice(0, 16).replace("T", " ")} UTC
        </time>
      </p>
      <PinControl key={item.id} item={item} />
      <div className="flex flex-wrap items-center gap-2">
        {["Save", "Schedule"].map((label) => (
          <Button key={label} type="button" variant="outline" disabled className="min-h-11 sm:min-h-8">
            {label}
          </Button>
        ))}
        <span className="text-sm text-[#4a5878]">Coming later</span>
      </div>
    </div>
  );
}

type Props = { item: PanelItem; onClose: () => void };

/** Desktop panel. Esc closes it; the parent returns focus to the card that opened it. */
export const ResultPanel = forwardRef<HTMLElement, Props>(function ResultPanel({ item, onClose }, ref) {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") onClose();
  };
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      aria-label="Result"
      onKeyDown={onKeyDown}
      className="flex min-h-0 w-2/5 min-w-80 shrink-0 flex-col overflow-y-auto border-l border-[#d9e6fa] bg-white"
    >
      <ResultBody
        item={item}
        back={
          <Button type="button" variant="ghost" onClick={onClose} className="-ml-2 w-fit self-start">
            Close panel
          </Button>
        }
      />
    </aside>
  );
});
