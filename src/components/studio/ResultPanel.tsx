"use client";

import { forwardRef, type KeyboardEvent, type ReactNode } from "react";
import type { z } from "zod";
import { Button } from "@/components/shadcn/button";
import { WIDGET_REGISTRY, widgetsInGroup, type WidgetId } from "@/lib/dashboard/widget-registry";
import { isShowable } from "@/lib/studio/showable";
import { PanelItemSchema, SentimentDataSchema, ShareDataSchema, VisibilityDataSchema, type PanelItem } from "@/lib/studio";
import { CompetitorChangesDataSchema } from "@/lib/studio/competitor-changes";
import { Suggestions } from "./AnswerStates";
import type { AskedPart } from "./ask-client";
import { PinControl } from "./PinControl";
import { SampleBadge } from "@/components/app/states";
import { CompetitorChangesList } from "./CompetitorChangesList";
import { WhatChanged } from "./WhatChanged";

/** A renderer strictly parses its widget's data and draws it, or returns null when the data is not a shape it can draw. */
export type Renderer = { draw(data: unknown): ReactNode | null };

function renderer<S extends z.ZodType>(schema: S, render: (data: z.infer<S>) => ReactNode): Renderer {
  return {
    draw(data) {
      const parsed = schema.safeParse(data);
      return parsed.success ? render(parsed.data) : null;
    },
  };
}

const pct = (n: number) => `${Math.round(n * 100)}%`;
type Bar = { name: string; value: number; label: string; emphasis?: boolean };

function Bars({ rows }: { rows: Bar[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.name} className="min-w-0">
          <div className="flex justify-between gap-2 text-sm">
            <span className={`min-w-0 break-words ${r.emphasis ? "font-semibold" : ""}`}>{r.name}</span>
            <span className="shrink-0 font-mono">{r.label}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-(--app-sidebar)">
            <div className="h-2 rounded-full bg-(--app-primary)" style={{ width: `${Math.min(100, Math.max(0, Math.round(r.value * 100)))}%` }} />
          </div>
        </li>
      ))}
    </ul>
  );
}

/** Every showable widget has a renderer (tested). Adding a showable widget means adding its renderer here. */
export const PANEL_RENDERERS: Partial<Record<WidgetId, Renderer>> = {
  share: renderer(ShareDataSchema, (d) => (
    <div className="flex min-w-0 flex-col gap-4">
      <Bars rows={d.slices.map((s) => ({ name: s.name, value: s.share, label: pct(s.share), emphasis: s.isBrand }))} />
      <WhatChanged changes={d.changes} />
    </div>
  )),
  visibility: renderer(VisibilityDataSchema, (d) => (
    <div className="flex min-w-0 flex-col gap-4">
      <Bars rows={d.rows.map((r) => ({ name: r.name, value: r.visibility, label: pct(r.visibility), emphasis: r.isBrand }))} />
      <WhatChanged changes={d.changes} />
    </div>
  )),
  sentiment: renderer(SentimentDataSchema, (d) => {
    const pts = Math.round(d.change * 100);
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm">
          Your sentiment score: <span className="font-mono font-semibold">{pct(d.brandScore)}</span>{" "}
          <span className="text-(--app-text-muted)">({pts === 0 ? "no change" : `${pts > 0 ? "+" : ""}${pts} points`})</span>
        </p>
        <Bars rows={d.rows.map((r) => ({ name: r.name, value: r.score, label: pct(r.score), emphasis: r.isBrand }))} />
      </div>
    );
  }),
  "competitor-changes": renderer(CompetitorChangesDataSchema, (d) => <CompetitorChangesList data={d} />),
};

/**
 * The D8.6 gate. A part is drawn only when all four hold: it came from our own ask route, its status is "ok", the item passes
 * `PanelItemSchema` and its widget's data schema, and the widget has a renderer. Otherwise null, and the panel shows the text line.
 */
export function drawable(asked: AskedPart | null | undefined): PanelItem | null {
  if (asked?.origin !== "studio-ask") return null;
  const { output } = asked.part;
  if (output.status !== "ok") return null;
  const item = PanelItemSchema.safeParse(output.item);
  if (!item.success) return null;
  const r = PANEL_RENDERERS[item.data.widgetId];
  return r && r.draw(item.data.data) !== null ? item.data : null;
}

function Widget({ item }: { item: PanelItem }) {
  const drawn = PANEL_RENDERERS[item.widgetId]?.draw(item.data) ?? null;
  return drawn ?? <p role="status" className="text-sm text-(--app-text-muted)">This result cannot be drawn yet.</p>;
}

/** 2 or 3 siblings from the widget's own group, showable ones first (#159 section 2). */
export function followUps(id: WidgetId): WidgetId[] {
  const siblings = widgetsInGroup(WIDGET_REGISTRY[id].group).map((w) => w.id as WidgetId).filter((w) => w !== id);
  return [...siblings.filter(isShowable), ...siblings.filter((w) => !isShowable(w))].slice(0, 3);
}

type BodyProps = { item: PanelItem; titleId?: string; back?: ReactNode; onAsk?: (question: string) => void };

/** The result itself: title, widget, source, last refresh, sample label, follow-ups and the actions that are not built yet. */
export function ResultBody({ item, titleId, back, onAsk }: BodyProps) {
  return (
    <div className="flex min-w-0 flex-col gap-4 p-4">
      {back}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={titleId} className="min-w-0 break-words text-lg font-semibold text-(--app-heading)">
          {item.title}
        </h2>
        {item.sample ? <SampleBadge /> : null}
      </div>
      <Widget item={item} />
      <p className="text-sm text-(--app-text-muted)">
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
        <span className="text-sm text-(--app-text-muted)">Coming later</span>
      </div>
      {onAsk ? (
        <div className="flex min-w-0 flex-col gap-2">
          <p className="text-sm text-(--app-text-muted)">You can also ask:</p>
          <Suggestions ids={followUps(item.widgetId)} onAsk={onAsk} label="Follow-up questions" />
        </div>
      ) : null}
    </div>
  );
}

type Props = { onClose: () => void; busy?: boolean; children: ReactNode };

/** Desktop panel. Esc closes it; the parent returns focus to the card that opened it. */
export const ResultPanel = forwardRef<HTMLElement, Props>(function ResultPanel({ onClose, busy, children }, ref) {
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Escape") onClose();
  };
  return (
    <aside
      ref={ref}
      tabIndex={-1}
      aria-label="Result"
      aria-busy={busy || undefined}
      onKeyDown={onKeyDown}
      className="flex min-h-0 w-2/5 min-w-80 shrink-0 flex-col overflow-y-auto border-l border-(--app-divider) bg-white"
    >
      {children}
    </aside>
  );
});
