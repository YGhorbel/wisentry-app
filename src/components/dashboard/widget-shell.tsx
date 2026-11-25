"use client";

import { IconGripVertical, IconX } from "@tabler/icons-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { CATEGORY_LABELS, getWidget, type WidgetId } from "@/lib/dashboard/widget-registry";
import { cn } from "@/lib/utils";
import { WidgetFitRoot, useWidgetFit } from "./widget-fit";

export function WidgetShell({
  id,
  editing,
  limit,
  sizeLabel,
  onRemove,
  children,
}: {
  id: WidgetId;
  editing: boolean;
  limit: "min" | "max" | null;
  sizeLabel?: string;
  onRemove?: () => void;
  children: ReactNode;
}) {
  return (
    <WidgetFitRoot
      className={cn(
        "rounded-xl border border-border bg-background shadow-sm transition-[box-shadow,ring-color] duration-150",
        editing && "outline-dashed outline-1 outline-border",
        limit === "min" && "ring-2 ring-amber-400/80",
        limit === "max" && "ring-2 ring-sky-400/80",
      )}
    >
      <WidgetShellChrome
        id={id}
        editing={editing}
        limit={limit}
        sizeLabel={sizeLabel}
        onRemove={onRemove}
      >
        {children}
      </WidgetShellChrome>
    </WidgetFitRoot>
  );
}

function WidgetShellChrome({
  id,
  editing,
  limit,
  sizeLabel,
  onRemove,
  children,
}: {
  id: WidgetId;
  editing: boolean;
  limit: "min" | "max" | null;
  sizeLabel?: string;
  onRemove?: () => void;
  children: ReactNode;
}) {
  const meta = getWidget(id);
  const { density, isNarrow } = useWidgetFit();

  return (
    <>
      <div
        className={cn(
          "flex shrink-0 items-center gap-2 border-b border-border/70",
          density === "xs" ? "px-1.5 py-1" : "px-2 py-1.5",
        )}
      >
        {editing ? (
          <button
            type="button"
            className="board-drag-handle inline-flex size-7 cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground active:cursor-grabbing"
            aria-label={`Drag ${meta.title}`}
          >
            <IconGripVertical className="size-4" />
          </button>
        ) : null}
        <div className="min-w-0 flex-1">
          <p
            className={cn(
              "truncate font-medium",
              density === "xs" ? "text-xs" : "text-sm",
            )}
          >
            {meta.title}
          </p>
          {!isNarrow ? (
            <p className="truncate text-[10px] text-muted-foreground">{CATEGORY_LABELS[meta.category]}</p>
          ) : null}
        </div>
        {sizeLabel ? (
          <Badge variant="outline" className="font-mono text-[10px]">
            {sizeLabel}
          </Badge>
        ) : null}
        {limit ? (
          <Badge
            variant="outline"
            className={cn(
              "text-[10px] uppercase",
              limit === "min" && "border-amber-300 bg-amber-50 text-amber-900",
              limit === "max" && "border-sky-300 bg-sky-50 text-sky-900",
            )}
          >
            {limit === "min" ? "Min" : "Max"}
          </Badge>
        ) : null}
        {editing && onRemove ? (
          <Button type="button" variant="outline" size="icon-sm" aria-label={`Remove ${meta.title}`} onClick={onRemove}>
            <IconX />
          </Button>
        ) : null}
      </div>
      <div
        className={cn(
          "widget-body flex min-h-0 flex-1 flex-col overflow-hidden",
          density === "xs" ? "p-1.5" : density === "sm" ? "p-2" : "p-2.5",
        )}
      >
        {children}
      </div>
    </>
  );
}
