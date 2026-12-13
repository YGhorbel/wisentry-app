"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Responsive,
  useContainerWidth,
  verticalCompactor,
  type Layout,
  type LayoutItem as RglLayoutItem,
} from "react-grid-layout";
import {
  BREAKPOINTS,
  COLS,
  clampItem,
  limitEdge,
  withConstraints,
  type Breakpoint,
  type LayoutItem,
} from "@/lib/dashboard/board-layout";
import {
  applyBoardAction,
  blockedMessage,
  cancelledMessage,
  changeMessage,
  isMoveAction,
  type BoardAction,
} from "@/lib/dashboard/board-keyboard";
import { getWidget, isWidgetId, type WidgetId } from "@/lib/dashboard/widget-registry";
import { BoardWidget } from "./board-widgets";
import { WidgetShell, type WidgetKeyboard } from "./widget-shell";
import "react-grid-layout/css/styles.css";
import "./board-grid.css";

function toRgl(items: LayoutItem[]): Layout {
  return items.map((item) => ({
    i: item.i,
    x: item.x,
    y: item.y,
    w: item.w,
    h: item.h,
    minW: item.minW,
    minH: item.minH,
    maxW: item.maxW,
    maxH: item.maxH,
  }));
}

function fromRgl(layout: Layout, cols: number): LayoutItem[] {
  return withConstraints(
    layout
      .filter((item) => isWidgetId(item.i))
      .map((item) =>
        clampItem(
          {
            i: item.i as WidgetId,
            x: item.x,
            y: item.y,
            w: item.w,
            h: item.h,
            minW: item.minW ?? 1,
            minH: item.minH ?? 1,
            maxW: item.maxW ?? cols,
            maxH: item.maxH ?? 20,
          },
          cols,
        ),
      ),
    cols,
  );
}

export function BoardGrid({
  layouts,
  editing,
  onLayoutsChange,
  onRemove,
}: {
  layouts: Partial<Record<Breakpoint, LayoutItem[]>>;
  editing: boolean;
  onLayoutsChange: (next: Partial<Record<Breakpoint, LayoutItem[]>>, active: Breakpoint) => void;
  onRemove: (id: WidgetId) => void;
}) {
  const { width, containerRef, mounted } = useContainerWidth({ measureBeforeMount: false });
  const [activeBp, setActiveBp] = useState<Breakpoint>("lg");
  const [limitHits, setLimitHits] = useState<Partial<Record<WidgetId, "min" | "max" | null>>>({});
  const [liveSizes, setLiveSizes] = useState<Partial<Record<WidgetId, string>>>({});

  const rglLayouts = useMemo(() => {
    const out: Partial<Record<Breakpoint, Layout>> = {};
    for (const bp of Object.keys(COLS) as Breakpoint[]) {
      out[bp] = toRgl(layouts[bp] ?? []);
    }
    return out;
  }, [layouts]);

  const ids = useMemo(() => {
    const lg = layouts.lg ?? layouts[activeBp] ?? [];
    return lg.map((item) => item.i);
  }, [layouts, activeBp]);

  const colsNow = COLS[activeBp];

  const handleBreakpointChange = useCallback((bp: string) => {
    if (bp in COLS) setActiveBp(bp as Breakpoint);
  }, []);

  const publish = useCallback(
    (current: Layout, all: Partial<Record<Breakpoint, Layout>>, bp: Breakpoint) => {
      const next: Partial<Record<Breakpoint, LayoutItem[]>> = { ...layouts };
      for (const key of Object.keys(COLS) as Breakpoint[]) {
        const src = all[key] ?? (key === bp ? current : rglLayouts[key]);
        if (src) next[key] = fromRgl(src, COLS[key]);
      }
      if (!next.lg) next.lg = fromRgl(current, COLS.lg);
      onLayoutsChange(next, bp);
    },
    [layouts, onLayoutsChange, rglLayouts],
  );

  const onLayoutChange = useCallback(
    (current: Layout, all: Partial<Record<Breakpoint, Layout>>) => {
      publish(current, all, activeBp);
    },
    [activeBp, publish],
  );

  const onResize = useCallback(
    (_layout: Layout, _oldItem: RglLayoutItem | null, newItem: RglLayoutItem | null) => {
      if (!newItem || !isWidgetId(newItem.i)) return;
      const id = newItem.i;
      const edge = limitEdge(newItem.w, newItem.h, id, colsNow);
      setLimitHits((prev) => (prev[id] === edge ? prev : { ...prev, [id]: edge }));
      setLiveSizes((prev) => ({ ...prev, [id]: `${newItem.w}×${newItem.h}` }));
    },
    [colsNow],
  );

  const onResizeStop = useCallback(
    (current: Layout, _old: RglLayoutItem | null, newItem: RglLayoutItem | null) => {
      if (newItem && isWidgetId(newItem.i)) {
        const id = newItem.i;
        setLiveSizes((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        setLimitHits((prev) => ({ ...prev, [id]: limitEdge(newItem.w, newItem.h, id, colsNow) }));
      }
      publish(current, { ...rglLayouts, [activeBp]: current }, activeBp);
    },
    [activeBp, colsNow, publish, rglLayouts],
  );

  // Keyboard and menu editing (issue #246 B7). One "session" per widget: the layout before its first keyboard change,
  // so Escape can put it back. Changing another widget, a pointer drag or resize, or leaving edit mode ends it.
  const [announcement, setAnnouncement] = useState("");
  const session = useRef<{ id: WidgetId; bp: Breakpoint; before: LayoutItem[] } | null>(null);
  const say = useCallback((text: string) => {
    // A trailing no-break space toggles so the same words twice in a row still count as a change for screen readers.
    setAnnouncement((prev) => (prev === text ? `${text} ` : text));
  }, []);

  useEffect(() => {
    if (!editing) session.current = null;
  }, [editing]);

  const itemsFor = useCallback(
    (bp: Breakpoint) => layouts[bp] ?? withConstraints(layouts.lg ?? [], COLS[bp]),
    [layouts],
  );

  const runAction = useCallback(
    (id: WidgetId, action: BoardAction) => {
      const bp = activeBp;
      const before = itemsFor(bp);
      const title = getWidget(id).title;
      const next = applyBoardAction(before, id, action, COLS[bp]);
      if (!next) {
        say(blockedMessage(title, action));
        return;
      }
      if (session.current?.id !== id || session.current.bp !== bp) session.current = { id, bp, before };
      onLayoutsChange({ ...layouts, [bp]: next }, bp);
      const item = next.find((other) => other.i === id)!;
      if (!isMoveAction(action)) {
        setLimitHits((prev) => ({ ...prev, [id]: limitEdge(item.w, item.h, id, COLS[bp]) }));
      }
      say(changeMessage(title, action, item));
    },
    [activeBp, itemsFor, layouts, onLayoutsChange, say],
  );

  const cancel = useCallback(
    (id: WidgetId) => {
      const open = session.current;
      if (!open || open.id !== id) return false;
      session.current = null;
      onLayoutsChange({ ...layouts, [open.bp]: open.before }, open.bp);
      const item = open.before.find((other) => other.i === id);
      setLimitHits((prev) => ({ ...prev, [id]: null }));
      if (item) say(cancelledMessage(getWidget(id).title, item));
      return true;
    },
    [layouts, onLayoutsChange, say],
  );

  const keyboardFor = (id: WidgetId): WidgetKeyboard => ({
    onAction: (action) => runAction(id, action),
    onCancel: () => cancel(id),
    canDo: (action) => applyBoardAction(itemsFor(activeBp), id, action, COLS[activeBp]) !== null,
  });

  const endSession = useCallback(() => {
    session.current = null;
  }, []);

  if (ids.length === 0) return null;

  return (
    <div ref={containerRef} className="board-grid w-full min-w-0">
      <div data-slot="board-announcer" aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </div>
      {mounted ? (
        <Responsive
          className="layout"
          width={width}
          layouts={rglLayouts}
          breakpoints={{ ...BREAKPOINTS }}
          cols={{ ...COLS }}
          rowHeight={56}
          margin={[12, 12]}
          containerPadding={[0, 0]}
          dragConfig={{
            enabled: editing,
            handle: ".board-drag-handle",
            bounded: true,
          }}
          resizeConfig={{
            enabled: editing,
            handles: ["se", "s", "e"],
          }}
          compactor={verticalCompactor}
          onBreakpointChange={handleBreakpointChange}
          onLayoutChange={onLayoutChange}
          onDragStop={endSession}
          onResize={onResize}
          onResizeStop={(current, old, item) => {
            endSession();
            onResizeStop(current, old, item);
          }}
        >
        {ids.map((id) => (
          <div key={id} className="h-full min-h-0 min-w-0">
            <WidgetShell
              id={id}
              editing={editing}
              limit={limitHits[id] ?? null}
              sizeLabel={liveSizes[id]}
              onRemove={editing ? () => onRemove(id) : undefined}
              keyboard={editing ? keyboardFor(id) : undefined}
            >
              <BoardWidget id={id} />
            </WidgetShell>
          </div>
        ))}
        </Responsive>
      ) : (
        <div className="min-h-[320px] rounded-xl border border-dashed border-border" />
      )}
    </div>
  );
}
