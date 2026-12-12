"use client";

import { Info } from "lucide-react";
import type { ReactNode } from "react";
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from "@/components/shadcn/popover";
import { cn } from "@/lib/utils";

/**
 * The section info toggletip (issue #246 B8, finding A4): a real button that opens a popover on click, Enter or Space,
 * closes on Esc or an outside press, and hands focus back to the button. The info is never the only home of a fact:
 * each section's subtitle and empty states carry what a user needs. `className` sets colour or margins in tight rows
 * (issue #246 B9); keep the 44px touch target.
 */
export function InfoToggletip({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <Popover>
      <PopoverTrigger
        type="button"
        aria-label={`About ${label}`}
        className={cn(
          "inline-flex size-11 shrink-0 items-center justify-center rounded-(--app-radius-control) text-muted-foreground transition-colors duration-(--app-motion-fast) hover:bg-(--app-sidebar) hover:text-foreground data-popup-open:bg-(--app-sidebar) data-popup-open:text-foreground md:size-8",
          className,
        )}
      >
        <Info className="size-5" aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="start" className="max-w-[calc(100vw-2rem)] gap-1 p-4 shadow-(--app-shadow-overlay) focus-visible:outline-none!">
        <PopoverTitle className="text-sm font-semibold text-(--app-heading)">About {label}</PopoverTitle>
        <PopoverDescription render={<div />} className="text-sm leading-normal text-(--app-text)">{children}</PopoverDescription>
      </PopoverContent>
    </Popover>
  );
}
