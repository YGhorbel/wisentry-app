"use client";

import { ArrowLeftIcon, PlusIcon, SearchIcon } from "lucide-react";
import { useEffect, useId, useMemo, useRef, useState, type ComponentProps } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/shadcn/card";
import { Input } from "@/components/shadcn/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/shadcn/sheet";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/shadcn/tabs";
import {
  CATEGORY_LABELS,
  WIDGET_CATEGORIES,
  WIDGET_GROUPS,
  WIDGET_IDS,
  footprintLabel,
  listWidgets,
  widgetsInGroup,
  type WidgetCategory,
  type WidgetDefinition,
  type WidgetGroupId,
  type WidgetId,
} from "@/lib/dashboard/widget-registry";
import { cn } from "@/lib/utils";

function PreviewThumb({ kind }: { kind: "kpi" | "chart" | "list" | "table" | "mix" }) {
  if (kind === "kpi") {
    return (
      <div className="grid h-14 grid-cols-3 gap-1 rounded-md bg-(--app-sidebar) p-1.5">
        {[1, 2, 3].map((n) => (
          <div key={n} className="rounded bg-background/80" />
        ))}
      </div>
    );
  }
  if (kind === "chart") {
    return (
      <div className="flex h-14 items-end gap-1 rounded-md bg-(--app-sidebar) p-1.5">
        {[40, 70, 55, 85, 60, 90].map((h, i) => (
          <div key={i} className="flex-1 rounded-sm bg-azure/40" style={{ height: `${h}%` }} />
        ))}
      </div>
    );
  }
  if (kind === "table") {
    return (
      <div className="flex h-14 flex-col gap-1 rounded-md bg-(--app-sidebar) p-1.5">
        {[1, 2, 3].map((n) => (
          <div key={n} className="h-2 rounded bg-background/80" />
        ))}
      </div>
    );
  }
  if (kind === "mix") {
    return (
      <div className="grid h-14 grid-cols-2 gap-1 rounded-md bg-(--app-sidebar) p-1.5">
        <div className="rounded bg-azure/30" />
        <div className="flex flex-col gap-1">
          <div className="h-2 rounded bg-background/80" />
          <div className="h-2 rounded bg-background/80" />
          <div className="h-2 rounded bg-background/80" />
        </div>
      </div>
    );
  }
  return (
    <div className="flex h-14 flex-col justify-center gap-1 rounded-md bg-(--app-sidebar) p-1.5">
      {[1, 2, 3].map((n) => (
        <div key={n} className="h-1.5 rounded bg-background/80" style={{ width: `${100 - n * 12}%` }} />
      ))}
    </div>
  );
}

function matches(w: WidgetDefinition, q: string): boolean {
  return (
    w.title.toLowerCase().includes(q) ||
    w.description.toLowerCase().includes(q) ||
    CATEGORY_LABELS[w.category].toLowerCase().includes(q)
  );
}

function WidgetList({
  label,
  widgets,
  added,
  editing,
  onAdd,
  onRemove,
}: {
  label: string;
  widgets: WidgetDefinition[];
  added: Set<WidgetId>;
  editing: boolean;
  onAdd: (id: WidgetId) => void;
  onRemove: (id: WidgetId) => void;
}) {
  if (widgets.length === 0) {
    return <p className="py-8 text-center text-sm text-muted-foreground">No widgets match.</p>;
  }
  return (
    <ul aria-label={label} className="flex flex-col gap-2">
      {widgets.map((w) => {
        const id = w.id as WidgetId;
        const isAdded = added.has(id);
        return (
          <li key={w.id} data-widget-id={w.id}>
            <Card className={cn("gap-0 py-0 shadow-none", isAdded && "border-azure/40")}>
              <CardHeader className="gap-2 p-3">
                <PreviewThumb kind={w.preview} />
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <CardTitle className="text-sm">{w.title}</CardTitle>
                    <CardDescription className="text-xs">{w.description}</CardDescription>
                    {editing ? (
                      <p className="mt-1 font-mono text-xs text-muted-foreground">{footprintLabel(w)}</p>
                    ) : null}
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    <Badge variant="outline" className="text-xs">
                      {CATEGORY_LABELS[w.category]}
                    </Badge>
                    {isAdded ? (
                      <Button type="button" size="sm" variant="secondary" onClick={() => onRemove(id)}>
                        Added · Remove
                      </Button>
                    ) : (
                      <Button type="button" size="sm" className="gap-1" onClick={() => onAdd(id)}>
                        <PlusIcon className="size-3.5" aria-hidden="true" />
                        Add
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
            </Card>
          </li>
        );
      })}
    </ul>
  );
}

function GroupTiles({
  tileRef,
  onOpen,
}: {
  tileRef: (id: WidgetGroupId, el: HTMLButtonElement | null) => void;
  onOpen: (id: WidgetGroupId) => void;
}) {
  return (
    <ul aria-label="Widget groups" className="grid grid-cols-1 gap-2">
      {WIDGET_GROUPS.map((g) => {
        const n = widgetsInGroup(g.id).length;
        return (
          <li key={g.id}>
            <button
              type="button"
              ref={(el) => tileRef(g.id, el)}
              onClick={() => onOpen(g.id)}
              className="flex w-full min-w-0 flex-col items-start gap-1 rounded-lg border border-border p-3 text-left hover:bg-(--app-sidebar) focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 motion-safe:transition-colors"
            >
              <span className="text-sm font-medium break-words">{g.label}</span>
              <span className="text-xs break-words text-muted-foreground">{g.question}</span>
              <span className="font-mono text-xs text-muted-foreground">
                {n} {n === 1 ? "widget" : "widgets"}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

const FIRST_GROUP = WIDGET_GROUPS[0].id;

export function WidgetLibrary({
  open,
  onOpenChange,
  added,
  onAdd,
  onRemove,
  editing = false,
  initialGroup,
  finalFocus,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  added: Set<WidgetId>;
  onAdd: (id: WidgetId) => void;
  onRemove: (id: WidgetId) => void;
  /** Size labels show only while the board is in Edit layout (H29). */
  editing?: boolean;
  /**
   * A deep link (`/dashboard?group=`). Absent: the sheet opens as it was left. A group id: it opens on the All tab with that group
   * open and focus on Back. Null (an unknown, empty or stale id): it opens on the group tiles with focus on the first tile.
   */
  initialGroup?: WidgetGroupId | null;
  /** Where focus goes when the sheet closes (the Base UI popup's `finalFocus`). */
  finalFocus?: ComponentProps<typeof SheetContent>["finalFocus"];
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<WidgetCategory | "all">("all");
  const [group, setGroup] = useState<WidgetGroupId | null>(null);
  const tiles = useRef(new Map<WidgetGroupId, HTMLButtonElement>());
  const backRef = useRef<HTMLButtonElement>(null);
  const firstTileRef = useRef<HTMLButtonElement | null>(null);
  const focusAfter = useRef<WidgetGroupId | "back" | null>(null);
  const headingId = useId();
  const [wasOpen, setWasOpen] = useState(false);

  // A deep-linked open starts clean on the All tab. Set while rendering, so the first painted sheet is already on the group.
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open && initialGroup !== undefined) {
      setQuery("");
      setCategory("all");
      setGroup(initialGroup);
    }
  }

  const q = query.trim().toLowerCase();
  const filtered = useMemo(
    () => listWidgets(category === "all" ? undefined : category).filter((w) => !q || matches(w, q)),
    [category, q],
  );
  const openGroup = WIDGET_GROUPS.find((g) => g.id === group);

  // After a group opens, focus goes to Back; after Back, it returns to that group's tile.
  useEffect(() => {
    const target = focusAfter.current;
    if (!target) return;
    focusAfter.current = null;
    (target === "back" ? backRef.current : tiles.current.get(target))?.focus();
  }, [group]);

  const listProps = { added, editing, onAdd, onRemove };

  function tileRef(id: WidgetGroupId, el: HTMLButtonElement | null) {
    if (el) tiles.current.set(id, el);
    else tiles.current.delete(id);
    if (id === FIRST_GROUP) firstTileRef.current = el;
  }

  function enterGroup(id: WidgetGroupId) {
    focusAfter.current = "back";
    setGroup(id);
  }

  function leaveGroup() {
    focusAfter.current = group;
    setGroup(null);
  }

  let allTab;
  if (q) {
    allTab = <WidgetList label="Search results" widgets={filtered} {...listProps} />;
  } else if (openGroup) {
    allTab = (
      <div className="flex flex-col gap-3">
        <div className="flex min-w-0 flex-col items-start gap-1">
          <Button
            ref={backRef}
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1 px-1.5"
            aria-describedby={headingId}
            onClick={leaveGroup}
          >
            <ArrowLeftIcon className="size-4" aria-hidden="true" />
            Back to groups
          </Button>
          <h3 id={headingId} className="text-sm font-medium break-words">
            {openGroup.label}
          </h3>
          <p className="text-xs break-words text-muted-foreground">{openGroup.question}</p>
        </div>
        <WidgetList label={openGroup.label} widgets={widgetsInGroup(openGroup.id)} {...listProps} />
      </div>
    );
  } else {
    allTab = <GroupTiles tileRef={tileRef} onOpen={enterGroup} />;
  }

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex w-full flex-col motion-reduce:transition-none sm:max-w-md"
        initialFocus={initialGroup === undefined ? true : initialGroup ? backRef : firstTileRef}
        finalFocus={finalFocus}
      >
        <SheetHeader>
          <SheetTitle>Widget library</SheetTitle>
          <SheetDescription>
            Pick a question to see its widgets, or search all {WIDGET_IDS.length}. The other tabs follow the dashboard
            pages.
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4">
          <div className="relative">
            <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
            <Input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search widgets"
              aria-label="Search widgets"
              className="pl-8"
            />
          </div>
          <Tabs
            value={category}
            onValueChange={(v) => setCategory(v as WidgetCategory | "all")}
            className="flex min-h-0 flex-1 flex-col"
          >
            <TabsList className="flex h-auto w-full flex-wrap justify-start gap-1">
              <TabsTrigger value="all">All</TabsTrigger>
              {WIDGET_CATEGORIES.map((c) => (
                <TabsTrigger key={c} value={c}>
                  {CATEGORY_LABELS[c]}
                </TabsTrigger>
              ))}
            </TabsList>
            <TabsContent value={category} className="mt-3 min-h-0 flex-1 overflow-auto">
              {category === "all" ? (
                allTab
              ) : (
                <WidgetList label={`${CATEGORY_LABELS[category]} widgets`} widgets={filtered} {...listProps} />
              )}
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  );
}
