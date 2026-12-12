"use client";

import { GripVerticalIcon, MessageCircleQuestionIcon, MoveIcon, XIcon } from "lucide-react";
import Link from "next/link";
import { useId, type KeyboardEvent, type ReactNode } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button, buttonVariants } from "@/components/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/shadcn/dropdown-menu";
import {
  BOARD_ACTION_LABELS,
  MOVE_ACTIONS,
  SIZE_ACTIONS,
  keyToBoardAction,
  type BoardAction,
} from "@/lib/dashboard/board-keyboard";
import { askHref } from "@/lib/dashboard/ask";
import { CATEGORY_LABELS, getWidget, type WidgetId } from "@/lib/dashboard/widget-registry";
import { cn } from "@/lib/utils";
import { WidgetFitRoot, useWidgetFit } from "./widget-fit";

/** Keyboard move and resize for one widget (issue #246 B7): the board grid runs and announces each action. */
export type WidgetKeyboard = {
  onAction: (action: BoardAction) => void;
  /** Escape: undo this widget's keyboard changes. Returns false when there was nothing to undo. */
  onCancel: () => boolean;
  canDo: (action: BoardAction) => boolean;
};

type ShellProps = {
  id: WidgetId;
  editing: boolean;
  limit: "min" | "max" | null;
  sizeLabel?: string;
  onRemove?: () => void;
  keyboard?: WidgetKeyboard;
  children: ReactNode;
};

export function WidgetShell({ id, editing, limit, sizeLabel, onRemove, keyboard, children }: ShellProps) {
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
        keyboard={keyboard}
      >
        {children}
      </WidgetShellChrome>
    </WidgetFitRoot>
  );
}

function MoveResizeMenu({
  title,
  keyboard,
  onKeyDown,
}: {
  title: string;
  keyboard: WidgetKeyboard;
  onKeyDown: (e: KeyboardEvent) => void;
}) {
  const item = (action: BoardAction) => (
    <DropdownMenuItem key={action} disabled={!keyboard.canDo(action)} onClick={() => keyboard.onAction(action)}>
      {BOARD_ACTION_LABELS[action]}
    </DropdownMenuItem>
  );
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="size-11 md:size-8"
            aria-label={`Move and resize ${title}`}
          />
        }
        onKeyDown={onKeyDown}
      >
        <MoveIcon aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        {MOVE_ACTIONS.map(item)}
        <DropdownMenuSeparator />
        {SIZE_ACTIONS.map(item)}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * "Ask about this" (issue #246 B10): opens Studio with the widget's question prefilled, never sent. A link styled as a
 * ghost button (data-slot="button", so no link reset recolours it), 44px below md and 32px at md+. Narrow widgets show
 * the icon only; the accessible name always starts with the visible words.
 */
function AskAboutThis({ id, title, iconOnly }: { id: WidgetId; title: string; iconOnly: boolean }) {
  return (
    <Link
      href={askHref(id)}
      prefetch={false}
      data-slot="button"
      className={cn(
        buttonVariants({ variant: "ghost", size: iconOnly ? "icon-sm" : "sm" }),
        "shrink-0 text-(--app-text-muted) hover:text-(--app-heading)",
        iconOnly ? "size-11 md:size-8" : "h-11 md:h-8",
      )}
    >
      <MessageCircleQuestionIcon aria-hidden />
      <span className={iconOnly ? "sr-only" : undefined}>Ask about this</span>
      <span className="sr-only">: {title}</span>
    </Link>
  );
}

function WidgetShellChrome({ id, editing, limit, sizeLabel, onRemove, keyboard, children }: ShellProps) {
  const meta = getWidget(id);
  const { density, isNarrow } = useWidgetFit();
  const hintId = useId();

  // Arrows move, Shift+arrows resize, Escape undoes this widget's keyboard changes. Focus stays on the handle.
  const onHandleKey = (e: KeyboardEvent) => {
    if (!keyboard) return;
    if (e.key === "Escape") {
      if (keyboard.onCancel()) e.preventDefault();
      return;
    }
    const action = keyToBoardAction(e);
    if (!action || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    keyboard.onAction(action);
  };
  const onTriggerKey = (e: KeyboardEvent) => {
    if (keyboard && e.key === "Escape" && keyboard.onCancel()) e.preventDefault();
  };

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
            className="board-drag-handle inline-flex size-7 cursor-grab items-center justify-center rounded-md text-muted-foreground hover:bg-(--app-sidebar) hover:text-foreground active:cursor-grabbing"
            aria-label={`Drag ${meta.title}`}
            aria-describedby={keyboard ? hintId : undefined}
            onKeyDown={onHandleKey}
          >
            <GripVerticalIcon className="size-4" aria-hidden />
            {keyboard ? (
              <span id={hintId} className="sr-only">
                Arrow keys move, Shift plus arrow keys resize, Escape cancels
              </span>
            ) : null}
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
            <p className="truncate text-xs text-muted-foreground">{CATEGORY_LABELS[meta.category]}</p>
          ) : null}
        </div>
        {sizeLabel ? (
          <Badge variant="outline" className="font-mono text-xs">
            {sizeLabel}
          </Badge>
        ) : null}
        {limit ? (
          <Badge
            variant="outline"
            className={cn(
              "text-xs uppercase",
              limit === "min" && "border-amber-300 bg-amber-50 text-amber-900",
              limit === "max" && "border-sky-300 bg-sky-50 text-sky-900",
            )}
          >
            {limit === "min" ? "Min" : "Max"}
          </Badge>
        ) : null}
        {!editing ? <AskAboutThis id={id} title={meta.title} iconOnly={isNarrow || density === "xs"} /> : null}
        {editing && keyboard ? (
          <MoveResizeMenu title={meta.title} keyboard={keyboard} onKeyDown={onTriggerKey} />
        ) : null}
        {editing && onRemove ? (
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="size-11 md:size-8"
            aria-label={`Remove ${meta.title}`}
            onClick={onRemove}
          >
            <XIcon aria-hidden="true" />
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
