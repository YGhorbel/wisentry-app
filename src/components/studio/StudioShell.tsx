"use client";

import type { ReactNode } from "react";
import { SidebarInset, SidebarProvider, SidebarTrigger } from "@/components/shadcn/sidebar";
import { TooltipProvider } from "@/components/shadcn/tooltip";
import { ClassViewProvider } from "./class-view";
import { StudioSidebar } from "./StudioSidebar";
import "./studio.css";

/**
 * `classSync` is the layout's class view reader (C5); it renders nothing and fills the class view context.
 * The shell carries no "Sample data" badge: each page shows its own, only while it shows sample data, so live pages never carry one.
 */
export function StudioShell({ children, inboxBadge, classSync }: { children: ReactNode; inboxBadge?: ReactNode; classSync?: ReactNode }) {
  return (
    <ClassViewProvider>
      {classSync}
      <TooltipProvider delay={0}>
        <div className="studio">
          <a href="#studio-main" className="studio-skip">
            Skip to content
          </a>
          <SidebarProvider className="h-svh! min-h-0!">
            <StudioSidebar inboxBadge={inboxBadge} />
            <SidebarInset id="studio-main" tabIndex={-1} className="min-w-0 bg-white outline-none md:m-2 md:rounded-xl md:border md:border-[#d9e6fa]">
              <header className="flex h-14 shrink-0 items-center justify-between gap-2 px-3">
                <SidebarTrigger className="size-11 cursor-pointer md:size-9" aria-label="Toggle sidebar" />
              </header>
              <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">{children}</div>
            </SidebarInset>
          </SidebarProvider>
        </div>
      </TooltipProvider>
    </ClassViewProvider>
  );
}
