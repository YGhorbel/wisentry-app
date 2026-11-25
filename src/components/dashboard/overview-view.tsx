"use client";

import { IconLayoutGrid, IconPlus, IconRefresh, IconSettings } from "@tabler/icons-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BoardGrid } from "@/components/dashboard/board-grid";
import { WidgetLibrary } from "@/components/dashboard/widget-library";
import { Button } from "@/components/shadcn/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/shadcn/empty";
import {
  BOARD_STORAGE_KEY,
  COLS,
  defaultBoardState,
  findOpenSlot,
  layoutHas,
  migrateFromLegacyStorage,
  packWidgets,
  removeFromLayout,
  serializeBoard,
  withConstraints,
  type BoardLayoutV3,
  type Breakpoint,
  type LayoutItem,
} from "@/lib/dashboard/board-layout";
import { formatWhen, snapshot } from "@/lib/dashboard/data";
import { WIDGET_IDS, type WidgetId } from "@/lib/dashboard/widget-registry";
import { PageHeader } from "./chrome";
import { DigestCard } from "./digest-card";
import { StateSkeleton } from "./state-skeleton";
import { useDashFilters } from "./shell";

const SAVE_DEBOUNCE_MS = 300;

export function OverviewView() {
  const { model, range } = useDashFilters();
  const data = snapshot(range, model);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [board, setBoard] = useState<BoardLayoutV3>(() => defaultBoardState());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const id = window.setTimeout(() => {
      setBoard(migrateFromLegacyStorage((key) => localStorage.getItem(key)));
      setReady(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  const persist = useCallback((next: BoardLayoutV3) => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      try {
        localStorage.setItem(BOARD_STORAGE_KEY, serializeBoard(next));
      } catch {
        // ignore quota
      }
    }, SAVE_DEBOUNCE_MS);
  }, []);

  const updateBoard = useCallback(
    (updater: (prev: BoardLayoutV3) => BoardLayoutV3) => {
      setBoard((prev) => {
        const next = updater(prev);
        persist(next);
        return next;
      });
    },
    [persist],
  );

  const layouts = board.layouts ?? { lg: board.items };
  const lgItems = layouts.lg ?? board.items;
  const added = useMemo(() => new Set(lgItems.map((item) => item.i)), [lgItems]);

  const onLayoutsChange = useCallback(
    (nextLayouts: Partial<Record<Breakpoint, LayoutItem[]>>, active: Breakpoint) => {
      updateBoard((prev) => {
        const items = withConstraints(nextLayouts.lg ?? nextLayouts[active] ?? prev.items, COLS.lg);
        return {
          ...prev,
          version: 3,
          items,
          layouts: {
            ...prev.layouts,
            ...nextLayouts,
            lg: items,
          },
        };
      });
    },
    [updateBoard],
  );

  const addWidget = useCallback(
    (id: WidgetId) => {
      updateBoard((prev) => {
        const current = prev.layouts?.lg ?? prev.items;
        if (layoutHas(current, id)) return prev;
        const layoutsNext: Partial<Record<Breakpoint, LayoutItem[]>> = { ...prev.layouts };
        for (const bp of Object.keys(COLS) as Breakpoint[]) {
          const list = layoutsNext[bp] ?? (bp === "lg" ? current : packWidgets(current.map((i) => i.i), COLS[bp]));
          if (layoutHas(list, id)) {
            layoutsNext[bp] = list;
            continue;
          }
          layoutsNext[bp] = [...list, findOpenSlot(list, id, COLS[bp])];
        }
        const items = layoutsNext.lg ?? current;
        return { ...prev, version: 3, items, layouts: layoutsNext };
      });
    },
    [updateBoard],
  );

  const removeWidget = useCallback(
    (id: WidgetId) => {
      updateBoard((prev) => {
        const layoutsNext: Partial<Record<Breakpoint, LayoutItem[]>> = {};
        for (const bp of Object.keys(COLS) as Breakpoint[]) {
          const list = prev.layouts?.[bp] ?? (bp === "lg" ? prev.items : []);
          layoutsNext[bp] = removeFromLayout(list, id);
        }
        return {
          ...prev,
          version: 3,
          items: layoutsNext.lg ?? removeFromLayout(prev.items, id),
          layouts: layoutsNext,
        };
      });
    },
    [updateBoard],
  );

  const resetBoard = useCallback(() => {
    const next = defaultBoardState();
    setBoard(next);
    persist(next);
  }, [persist]);

  return (
    <>
      <PageHeader
        title="My board"
        subtitle="Compose your analytics workspace from every section. Edit to drag and resize within each widget’s limits."
        info="Widgets come from Mentions, Answers, Sources, Searches, SEO, and Overview. Layout saves in this browser (v3). Min/max grid sizes prevent broken layouts."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => setLibraryOpen(true)}
          >
            <IconPlus className="size-4" />
            Add widget
          </Button>
          {editing ? (
            <>
              <Button type="button" variant="secondary" size="sm" className="gap-1.5" onClick={resetBoard}>
                <IconRefresh className="size-4" />
                Reset
              </Button>
              <Button type="button" size="sm" onClick={() => setEditing(false)}>
                Done
              </Button>
            </>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="gap-1.5"
              onClick={() => setEditing(true)}
            >
              <IconSettings className="size-4" />
              Edit layout
            </Button>
          )}
        </div>
      </PageHeader>

      <DigestCard />

      {ready && lgItems.length === 0 ? (
        <Empty className="border border-dashed py-16">
          <EmptyHeader>
            <EmptyTitle>Empty board</EmptyTitle>
            <EmptyDescription>Add widgets from the library to build your dashboard.</EmptyDescription>
          </EmptyHeader>
          <Button type="button" className="gap-1.5" onClick={() => setLibraryOpen(true)}>
            <IconLayoutGrid className="size-4" />
            Open library
          </Button>
        </Empty>
      ) : ready ? (
        <div className={editing ? "rounded-xl outline-dashed outline-1 outline-border p-1" : undefined}>
          <BoardGrid
            layouts={layouts}
            editing={editing}
            onLayoutsChange={onLayoutsChange}
            onRemove={removeWidget}
          />
        </div>
      ) : (
        <div
          role="status"
          aria-label="Loading board"
          className="min-h-[320px] rounded-xl border border-dashed border-border p-3"
        >
          <div aria-hidden="true">
            <StateSkeleton rows={4} />
          </div>
        </div>
      )}

      <WidgetLibrary
        open={libraryOpen}
        onOpenChange={setLibraryOpen}
        added={added}
        onAdd={addWidget}
        onRemove={removeWidget}
      />

      <p className="text-center text-xs text-muted-foreground">
        Sample board · {data.totalPrompts} prompts · updated {formatWhen(data.lastUpdatedAt)} · model {model} ·{" "}
        {range}d · {WIDGET_IDS.length} widgets in library
      </p>
    </>
  );
}
