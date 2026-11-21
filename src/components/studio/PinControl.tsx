"use client";

import { useState } from "react";
import { Button } from "@/components/shadcn/button";
import { pinToBoard } from "@/lib/studio/pins";
import type { PanelItem } from "@/lib/studio";

type State = "idle" | "pinned" | "already" | "error";

/**
 * "Pin to board" for one result. No gateway route saves pins yet, so this writes to the browser's board storage only
 * and says so on screen. Pass `key={item.id}` so the state resets when another result opens.
 */
export function PinControl({ item }: { item: PanelItem }) {
  const [state, setState] = useState<State>("idle");
  const done = state === "pinned" || state === "already";

  const pin = () => {
    let result: State = "error";
    try {
      result = pinToBoard(item, window.localStorage).status;
    } catch {
      result = "error";
    }
    setState(result);
  };

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <Button type="button" variant="outline" disabled={done} onClick={pin} className="min-h-11 w-fit sm:min-h-8">
        {done ? "Pinned" : "Pin to board"}
      </Button>
      {state === "pinned" || state === "already" ? (
        <p role="status" className="text-sm text-[#4a5878]">
          {state === "pinned" ? "Pinned to your board. Open the dashboard to see it." : "Already on your board."}
        </p>
      ) : null}
      {state === "error" ? (
        <p role="alert" className="text-sm text-[#b42318]">
          Could not pin: this browser blocked saving. Nothing was changed.
        </p>
      ) : null}
      <p className="text-sm break-words text-[#4a5878]">
        Local preview: saved in this browser only. [PLACEHOLDER: board pin upstream route]
      </p>
    </div>
  );
}
