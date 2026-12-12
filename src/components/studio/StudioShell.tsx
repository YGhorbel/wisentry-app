"use client";

import type { ReactNode } from "react";
import { AppShell } from "@/components/app/shell/AppShell";
import { ClassViewProvider } from "./class-view";
import "./studio.css";

/**
 * Studio inside the shared AppShell (issue #246 B4). `classSync` is the layout's class view reader (C5); it renders nothing
 * and fills the class view context. The shell carries no data mode badge: each page shows its own, only while it shows
 * sample data, so live pages never carry one.
 */
export function StudioShell({
  children,
  inboxBadge,
  classSync,
  account,
  setupBanner,
}: {
  children: ReactNode;
  inboxBadge?: ReactNode;
  classSync?: ReactNode;
  account?: ReactNode;
  setupBanner?: ReactNode;
}) {
  return (
    <ClassViewProvider>
      {classSync}
      <AppShell className="studio" inboxBadge={inboxBadge} account={account} setupBanner={setupBanner}>
        {children}
      </AppShell>
    </ClassViewProvider>
  );
}
