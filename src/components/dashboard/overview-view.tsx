"use client";

import { LayoutGridIcon, PlusIcon, RefreshCwIcon, SettingsIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BoardGrid } from "@/components/dashboard/board-grid";
import { WidgetLibrary } from "@/components/dashboard/widget-library";
import { Button } from "@/components/shadcn/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/shadcn/empty";
import {
  BOARD_STORAGE_KEY,
  COLS,
  emptyBoardState,
  findOpenSlot,
  layoutHas,
  migrateFromLegacyStorage,
  packWidgets,
  removeFromLayout,
  serializeBoard,
  starterBoardState,
  withConstraints,
  type BoardLayoutV4,
  type Breakpoint,
  type LayoutItem,
} from "@/lib/dashboard/board-layout";
import { formatWhen, snapshot } from "@/lib/dashboard/data";
import type { BoardData } from "@/lib/dashboard/source/types";
import { parseGroupParam } from "@/lib/dashboard/group-param";
import { WIDGET_IDS, type WidgetGroupId, type WidgetId } from "@/lib/dashboard/widget-registry";
import { BoardScope } from "./board-data";
import { ListenerMentionsCard } from "./listener-mentions-card";
import { PageHeader } from "./chrome";
import { DigestCard } from "./digest-card";
import { StateSkeleton } from "./state-skeleton";
import { useDashFilters } from "./shell";

const SAVE_DEBOUNCE_MS = 300;

/** `live`: the signed-in project's sections (DASHBOARD_SOURCE=live). Absent: the sample board, unchanged. */
export function OverviewView({ live }: { live?: BoardData } = {}) {
  const { model, range } = useDashFilters();
  const data = snapshot(range, model);
  const [ready, setReady] = useState(false);
  const [editing, setEditing] = useState(false);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [board, setBoard] = useState<BoardLayoutV4>(() => emptyBoardState());
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingSave = useRef<BoardLayoutV4 | null>(null);
  const router = useRouter();
  const pathname = usePathname();
  const query = useSearchParams().toString();
  const groupParam = new URLSearchParams(query).get("group");
  // `?group=` from the Studio's "Browse groups": undefined until a deep link opens the library, then the group or null (unknown id).
  const [linkGroup, setLinkGroup] = useState<WidgetGroupId | null | undefined>(undefined);
  const [seenGroupParam, setSeenGroupParam] = useState<string | null>(null);
  const addWidgetRef = useRef<HTMLButtonElement>(null);
  const openLibraryRef = useRef<HTMLButtonElement>(null);

  // Open only once the board has loaded, so the sheet does not open over the loading box. Each new param value opens it once.
  if (ready && groupParam !== seenGroupParam) {
    setSeenGroupParam(groupParam);
    if (groupParam !== null) {
      setLinkGroup(parseGroupParam(groupParam));
      setLibraryOpen(true);
    }
  }

  /** Drops `?group=` and keeps the rest, without a history entry, so a refresh or Back does not reopen the sheet. */
  const dropGroupParam = useCallback(() => {
    const sp = new URLSearchParams(query);
    if (!sp.has("group")) return;
    sp.delete("group");
    const qs = sp.toString();
    router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
  }, [pathname, query, router]);

  // An unknown, empty or stale id shows the group tiles and drops the param straight away. No error text.
  useEffect(() => {
    if (libraryOpen && linkGroup === null) dropGroupParam();
  }, [dropGroupParam, libraryOpen, linkGroup]);

  const onLibraryOpenChange = useCallback(
    (open: boolean) => {
      setLibraryOpen(open);
      if (open) return;
      setLinkGroup(undefined);
      dropGroupParam();
    },
    [dropGroupParam],
  );

  // On close, focus lands on "Open library" on an empty board, else on "Add widget" (a deep link has no trigger to return to).
  const libraryFinalFocus = useCallback(() => openLibraryRef.current ?? addWidgetRef.current ?? true, []);

  useEffect(() => {
    const id = window.setTimeout(() => {
      let loaded = emptyBoardState();
      try {
        loaded = migrateFromLegacyStorage((key) => localStorage.getItem(key));
      } catch {
        // blocked storage: show the empty board
      }
      setBoard(loaded);
      setReady(true);
    }, 0);
    return () => window.clearTimeout(id);
  }, []);

  const flushSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const next = pendingSave.current;
    pendingSave.current = null;
    if (!next) return;
    try {
      localStorage.setItem(BOARD_STORAGE_KEY, serializeBoard(next));
    } catch {
      // ignore quota
    }
  }, []);

  const persist = useCallback(
    (next: BoardLayoutV4) => {
      pendingSave.current = next;
      if (saveTimer.current) clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(flushSave, SAVE_DEBOUNCE_MS);
    },
    [flushSave],
  );

  // Leaving the board inside the save window: save the pending change now, so it is not lost, and cancel the timer,
  // so it cannot land after unmount and overwrite the next board's layout.
  useEffect(() => flushSave, [flushSave]);

  const updateBoard = useCallback(
    (updater: (prev: BoardLayoutV4) => BoardLayoutV4) => {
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
          version: 4,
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
        return { ...prev, version: 4, items, layouts: layoutsNext };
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
          version: 4,
          items: layoutsNext.lg ?? removeFromLayout(prev.items, id),
          layouts: layoutsNext,
        };
      });
    },
    [updateBoard],
  );

  const resetBoard = useCallback(
    (choice: "empty" | "starter") => {
      const next = choice === "starter" ? starterBoardState() : emptyBoardState();
      setBoard(next);
      persist(next);
      setResetOpen(false);
    },
    [persist],
  );

  return (
    <BoardScope live={live}>
      <PageHeader
        title="My board"
        subtitle="Your widgets from every section, in one place. Select Edit to move or resize them with the mouse or the keyboard."
        info="Widgets come from Mentions, Answers, Sources, Searches, SEO and Overview. Your layout is saved in this browser. Each widget has a smallest and a largest size, so the board stays readable."
      >
        <div className="flex flex-wrap items-center gap-2">
          <Button
            ref={addWidgetRef}
            type="button"
            variant="outline"
            size="sm"
            className="gap-1.5"
            onClick={() => setLibraryOpen(true)}
          >
            <PlusIcon className="size-4" aria-hidden="true" />
            Add widget
          </Button>
          {editing ? (
            <>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="gap-1.5"
                aria-expanded={resetOpen}
                aria-controls="board-reset-choices"
                onClick={() => setResetOpen((open) => !open)}
              >
                <RefreshCwIcon className="size-4" aria-hidden="true" />
                Reset
              </Button>
              {resetOpen ? (
                <div id="board-reset-choices" role="group" aria-label="Reset board" className="flex flex-wrap items-center gap-2">
                  <Button type="button" variant="outline" size="sm" onClick={() => resetBoard("empty")}>
                    Start empty
                  </Button>
                  <Button type="button" variant="outline" size="sm" onClick={() => resetBoard("starter")}>
                    Use the starter set
                  </Button>
                </div>
              ) : null}
              <Button
                type="button"
                size="sm"
                onClick={() => {
                  setResetOpen(false);
                  setEditing(false);
                }}
              >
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
              <SettingsIcon className="size-4" aria-hidden="true" />
              Edit layout
            </Button>
          )}
        </div>
      </PageHeader>

      {live ? (
        <>
          <DigestCard value={live.alerts} />
          <ListenerMentionsCard value={live.listener} />
        </>
      ) : (
        <DigestCard />
      )}

      {ready && lgItems.length === 0 ? (
        <Empty className="border border-dashed py-16">
          <EmptyHeader>
            <EmptyTitle>Empty board</EmptyTitle>
            <EmptyDescription>Add widgets from the library to build your dashboard.</EmptyDescription>
          </EmptyHeader>
          <Button ref={openLibraryRef} type="button" className="gap-1.5" onClick={() => setLibraryOpen(true)}>
            <LayoutGridIcon className="size-4" aria-hidden="true" />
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
        onOpenChange={onLibraryOpenChange}
        added={added}
        onAdd={addWidget}
        onRemove={removeWidget}
        editing={editing}
        initialGroup={linkGroup}
        finalFocus={libraryFinalFocus}
      />

      <p className="text-center text-xs text-muted-foreground">
        {live ? liveSummary(live) : `Sample board · ${data.totalPrompts} prompts · updated ${formatWhen(data.lastUpdatedAt)}`} · model {model} ·{" "}
        {range}d · {WIDGET_IDS.length} widgets in library
      </p>
    </BoardScope>
  );
}

function liveSummary({ mentions }: BoardData) {
  if (mentions.status === "ok") return `Live board · ${mentions.data.snapshot.totalPrompts} prompts · updated ${formatWhen(mentions.asOf)}`;
  return mentions.status === "empty" ? "Live board · no runs yet" : "Live board · data unavailable";
}
