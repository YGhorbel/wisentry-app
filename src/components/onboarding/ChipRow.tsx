"use client";

import { Button } from "@/components/shadcn/button";
import type { Chip } from "./types";

export function ChipRow({ chips, disabled, onPick }: { chips: Chip[]; disabled: boolean; onPick: (c: Chip) => void }) {
  if (chips.length === 0) return null;
  return (
    <div role="group" aria-label="Quick replies" className="flex flex-wrap gap-2">
      {chips.map((c) => (
        <Button key={c.id} type="button" variant="outline" disabled={disabled} onClick={() => onPick(c)} className="h-auto min-h-11 whitespace-normal px-3 py-1.5 text-left [overflow-wrap:anywhere]">
          {c.label}
        </Button>
      ))}
    </div>
  );
}
