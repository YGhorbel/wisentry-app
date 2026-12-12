"use client";

import Link from "next/link";
import { useState } from "react";
import { Button } from "@/components/shadcn/button";
import { pinToBoard, unpinFromBoard } from "@/lib/studio/pins";
import type { PanelItem } from "@/lib/studio";

type State = "idle" | "pinned" | "already" | "error" | "undone" | "undo-error";

/**
 * "Pin to board" for one result. No gateway route saves pins yet, so this writes to the browser's board storage only
 * and says so on screen. After a pin, a status line links to the board and offers Undo (H27 AF5).
 * Pass `key={item.id}` so the state resets when another result opens.
 */
export function PinControl({ item }: { item: PanelItem }) {
  const [state, setState] = useState<State>("idle");
  const done = state === "pinned" || state === "already" || state === "undo-error";

  const pin = () => {
    let result: State = "error";
    try {
      result = pinToBoard(item, window.localStorage).status;
    } catch {
      result = "error";
    }
    setState(result);
  };

  const undo = () => {
    let result: State = "undo-error";
    try {
      const status = unpinFromBoard(item.id, window.localStorage).status;
      result = status === "error" ? "undo-error" : "undone";
    } catch {
      result = "undo-error";
    }
    setState(result);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Button type="button" variant="outline" disabled={done} onClick={pin} className="min-h-11 w-fit sm:min-h-8">
        {done ? "Pinned" : "Pin to board"}
      </Button>
      {state === "pinned" || state === "already" ? (
        <p role="status" className="flex flex-wrap items-center gap-x-2 text-sm text-(--app-text-muted)">
          <span>{state === "pinned" ? "Pinned to your board." : "Already on your board."}</span>
          <Link href="/dashboard" className="text-link underline underline-offset-2">
            Open board
          </Link>
          {state === "pinned" ? (
            <Button type="button" variant="link" size="sm" onClick={undo} className="h-auto min-h-11 p-0 sm:min-h-0">
              Undo
            </Button>
          ) : null}
        </p>
      ) : null}
      {state === "undone" ? (
        <p role="status" className="text-sm text-(--app-text-muted)">
          Pin removed from your board.
        </p>
      ) : null}
      {state === "error" ? (
        <p role="alert" className="text-sm text-(--app-danger)">
          Could not pin: this browser blocked saving. Nothing was changed.
        </p>
      ) : null}
      {state === "undo-error" ? (
        <p role="alert" className="text-sm text-(--app-danger)">
          Could not undo: this browser blocked saving. The pin is still on your board.
        </p>
      ) : null}
      <p className="text-sm break-words text-(--app-text-muted)">
        Local preview: saved in this browser only. [PLACEHOLDER: board pin upstream route]
      </p>
    </div>
  );
}
