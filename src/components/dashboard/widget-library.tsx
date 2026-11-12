"use client";

import { IconPlus, IconSearch } from "@tabler/icons-react";
import { useMemo, useState } from "react";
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
  footprintLabel,
  listWidgets,
  type WidgetCategory,
  type WidgetId,
} from "@/lib/dashboard/widget-registry";
import { cn } from "@/lib/utils";

function PreviewThumb({ kind }: { kind: "kpi" | "chart" | "list" | "table" | "mix" }) {
  if (kind === "kpi") {
    return (
      <div className="grid h-14 grid-cols-3 gap-1 rounded-md bg-muted/60 p-1.5">
        {[1, 2, 3].map((n) => (
          <div key={n} className="rounded bg-background/80" />
        ))}
      </div>
    );
  }
  if (kind === "chart") {
    return (
      <div className="flex h-14 items-end gap-1 rounded-md bg-muted/60 p-1.5">
        {[40, 70, 55, 85, 60, 90].map((h, i) => (
          <div key={i} className="flex-1 rounded-sm bg-azure/40" style={{ height: `${h}%` }} />
        ))}
      </div>
    );
  }
  if (kind === "table") {
    return (
      <div className="flex h-14 flex-col gap-1 rounded-md bg-muted/60 p-1.5">
        {[1, 2, 3].map((n) => (
          <div key={n} className="h-2 rounded bg-background/80" />
        ))}
      </div>
    );
  }
  if (kind === "mix") {
    return (
      <div className="grid h-14 grid-cols-2 gap-1 rounded-md bg-muted/60 p-1.5">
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
    <div className="flex h-14 flex-col justify-center gap-1 rounded-md bg-muted/60 p-1.5">
      {[1, 2, 3].map((n) => (
        <div key={n} className="h-1.5 rounded bg-background/80" style={{ width: `${100 - n * 12}%` }} />
      ))}
    </div>
  );
}

export function WidgetLibrary({
  open,
  onOpenChange,
  added,
  onAdd,
  onRemove,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  added: Set<WidgetId>;
  onAdd: (id: WidgetId) => void;
  onRemove: (id: WidgetId) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState<WidgetCategory | "all">("all");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return listWidgets(category === "all" ? undefined : category).filter((w) => {
      if (!q) return true;
      return (
        w.title.toLowerCase().includes(q) ||
        w.description.toLowerCase().includes(q) ||
        CATEGORY_LABELS[w.category].toLowerCase().includes(q)
      );
    });
  }, [category, query]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="flex w-full flex-col sm:max-w-md">
        <SheetHeader>
          <SheetTitle>Widget library</SheetTitle>
          <SheetDescription>
            Add components from Mentions, Answers, Sources, Searches, SEO, and Overview. Each has min/max grid
            sizes so the board stays stable.
          </SheetDescription>
        </SheetHeader>
        <div className="flex min-h-0 flex-1 flex-col gap-3 px-4 pb-4">
          <div className="relative">
            <IconSearch className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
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
              <ul className="flex flex-col gap-2">
                {filtered.map((w) => {
                  const id = w.id as WidgetId;
                  const isAdded = added.has(id);
                  return (
                    <li key={w.id}>
                      <Card className={cn("gap-0 py-0 shadow-none", isAdded && "border-azure/40")}>
                        <CardHeader className="gap-2 p-3">
                          <PreviewThumb kind={w.preview} />
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <CardTitle className="text-sm">{w.title}</CardTitle>
                              <CardDescription className="text-xs">{w.description}</CardDescription>
                              <p className="mt-1 font-mono text-[10px] text-muted-foreground">
                                {footprintLabel(w)}
                              </p>
                            </div>
                            <div className="flex shrink-0 flex-col items-end gap-1">
                              <Badge variant="outline" className="text-[10px]">
                                {CATEGORY_LABELS[w.category]}
                              </Badge>
                              {isAdded ? (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => onRemove(id)}
                                >
                                  Added · Remove
                                </Button>
                              ) : (
                                <Button type="button" size="sm" className="gap-1" onClick={() => onAdd(id)}>
                                  <IconPlus className="size-3.5" />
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
                {filtered.length === 0 ? (
                  <li className="py-8 text-center text-sm text-muted-foreground">No widgets match.</li>
                ) : null}
              </ul>
            </TabsContent>
          </Tabs>
        </div>
      </SheetContent>
    </Sheet>
  );
}
