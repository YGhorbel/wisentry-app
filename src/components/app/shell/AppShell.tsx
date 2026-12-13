"use client";

import type { ReactNode } from "react";
import { SidebarProvider } from "@/components/shadcn/sidebar";
import { TooltipProvider } from "@/components/shadcn/tooltip";
import { cn } from "@/lib/utils";
import { AppHeader, type DataMode } from "./AppHeader";
import { AppSidebar } from "./AppSidebar";

export type AppShellProps = {
  children: ReactNode;
  /** The data mode for the whole area (Board). Leave unset where each page shows its own (Studio). */
  dataMode?: DataMode;
  projectName?: string;
  inboxBadge?: ReactNode;
  /** The footer account slot (the layout passes AccountMenuLoader, which knows whether Sign out applies). */
  account?: ReactNode;
  /** The "Finish setup" line under the header (B10); the layouts pass FinishSetupLoader, which shows it only where the gateway works. */
  setupBanner?: ReactNode;
  /** The area's layout class, e.g. `dash` or `studio`. */
  className?: string;
};

/**
 * The one app frame for Board (`/dashboard`) and Studio (`/studio`), issue #246 B4: skip link, sidebar nav, a header outside main,
 * and one `main#app-main` the skip link lands on. Below `md` the sidebar is a drawer (the shadcn Sheet).
 * The inset wrapper carries the shadcn SidebarInset classes, so the header can sit beside `main` instead of inside it.
 */
export function AppShell({ children, dataMode, projectName, inboxBadge, account, setupBanner, className }: AppShellProps) {
  return (
    // 300ms before a tooltip opens (issue #246 B8, A10): no flicker for pointer passes or screen-magnifier users.
    <TooltipProvider delay={300}>
      <div className={className}>
        <a
          href="#app-main"
          className="not-focus:sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-(--app-radius-control) focus:border focus:border-(--app-divider) focus:bg-(--app-surface) focus:px-4 focus:py-3 focus:text-(--app-heading)"
        >
          Skip to content
        </a>
        <SidebarProvider className="h-svh! min-h-0!">
          <AppSidebar inboxBadge={inboxBadge} account={account} projectName={projectName} dataMode={dataMode} />
          <div
            data-slot="sidebar-inset"
            className={cn(
              "relative flex w-full min-w-0 flex-1 flex-col overflow-hidden bg-(--app-surface)",
              "md:peer-data-[variant=inset]:m-2 md:peer-data-[variant=inset]:ml-0 md:peer-data-[variant=inset]:rounded-xl md:peer-data-[variant=inset]:shadow-sm md:peer-data-[variant=inset]:peer-data-[state=collapsed]:ml-2",
              "md:border md:border-(--app-divider)",
            )}
          >
            <AppHeader dataMode={dataMode} />
            {setupBanner}
            <main id="app-main" tabIndex={-1} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto outline-none">
              {children}
            </main>
          </div>
        </SidebarProvider>
      </div>
    </TooltipProvider>
  );
}
