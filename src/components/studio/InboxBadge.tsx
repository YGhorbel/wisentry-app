"use client";

import { SidebarMenuBadge } from "@/components/shadcn/sidebar";
import { openInboxCount } from "@/lib/studio";
import { useInbox } from "./useInbox";

/**
 * Unread count on the Inbox nav item. Shows only for live data with at least one open item: sample mode, loading and errors show nothing,
 * so the badge is never a made-up number.
 */
export function InboxBadge({ live = false }: { live?: boolean }) {
  const { value } = useInbox(live);
  if (!live || value?.status !== "ok") return null;
  const n = openInboxCount(value.data.items);
  if (n === 0) return null;
  return (
    <SidebarMenuBadge aria-label={`${n} waiting`} className="bg-(--app-primary) text-white">
      {n > 99 ? "99+" : n}
    </SidebarMenuBadge>
  );
}
