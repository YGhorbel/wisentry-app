"use client";

import { usePathname } from "next/navigation";
import { DataModeBadge } from "@/components/app/states";
import { SidebarTrigger } from "@/components/shadcn/sidebar";
import { pageTitle } from "./nav";

export type DataMode = { mode: "sample" } | { mode: "live"; asOf?: string };

/**
 * The top bar: the sidebar toggle, the page name as plain text (each page keeps its own h1), and the data mode when the whole
 * area shares one. The badge never sits in a wrapper that hides at small widths, so a phone sees it too.
 */
export function AppHeader({ dataMode }: { dataMode?: DataMode }) {
  const pathname = usePathname();
  return (
    <header className="flex h-14 shrink-0 items-center gap-2 border-b border-(--app-divider) px-2 md:px-3">
      <SidebarTrigger className="size-11 cursor-pointer md:size-9" />
      <span className="min-w-0 flex-1 truncate text-sm font-medium text-(--app-heading)">{pageTitle(pathname)}</span>
      {dataMode ? (
        <span className="shrink-0">
          <DataModeBadge {...dataMode} />
        </span>
      ) : null}
    </header>
  );
}
