"use client";

import { ChevronDownIcon } from "lucide-react";
import { Button } from "@/components/shadcn/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuTrigger } from "@/components/shadcn/dropdown-menu";
import { SAMPLE_PLUGINS } from "@/lib/studio";

const pill = "h-11 cursor-pointer gap-1 rounded-full border-0 bg-(--app-sidebar) px-4 text-(--app-heading) hover:bg-(--app-divider) sm:h-9";

/** Project and Plugins pickers under the prompt box. Read-only in v1: one sample project, plugin state from sample data. */
export function ProjectPluginsTray() {
  const on = SAMPLE_PLUGINS.rows.filter((row) => row.status === "configured").length;
  return (
    <div className="flex flex-wrap gap-2">
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="secondary" className={pill} />}>
          Project: Sample
          <ChevronDownIcon aria-hidden className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuGroup>
            <DropdownMenuLabel>[SAMPLE] Example project</DropdownMenuLabel>
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button type="button" variant="secondary" className={pill} />}>
          Plugins: {on} on
          <ChevronDownIcon aria-hidden className="size-4" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          <DropdownMenuGroup>
            {SAMPLE_PLUGINS.rows.map((row) => (
              <DropdownMenuLabel key={row.id} className="flex justify-between gap-6">
                <span>{row.name}</span>
                <span className="text-(--app-text-muted)">{row.status === "configured" ? "On" : "Off"}</span>
              </DropdownMenuLabel>
            ))}
          </DropdownMenuGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
