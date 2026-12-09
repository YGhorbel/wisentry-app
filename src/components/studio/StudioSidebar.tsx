"use client";

import { ActivityIcon, CalendarClockIcon, InboxIcon, MessageSquareQuoteIcon, PlugIcon, SettingsIcon, SplitIcon, SquarePenIcon } from "lucide-react";
import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/shadcn/sidebar";
import { SAMPLE_PLAYGROUNDS } from "@/lib/studio";

const NAV = [
  { href: "/studio/inbox", label: "Inbox", icon: InboxIcon },
  { href: "/studio/runs", label: "Runs", icon: ActivityIcon },
  { href: "/studio/claims", label: "AI claims", icon: MessageSquareQuoteIcon },
  { href: "/studio/gaps", label: "AI gaps", icon: SplitIcon },
  { href: "/studio/plugins", label: "Plugins", icon: PlugIcon },
  { href: "/studio/scheduled", label: "Scheduled", icon: CalendarClockIcon },
  { href: "/studio/settings", label: "Settings", icon: SettingsIcon },
] as const;

export function StudioSidebar({ inboxBadge }: { inboxBadge?: ReactNode } = {}) {
  const pathname = usePathname();
  const { setOpenMobile, isMobile } = useSidebar();
  const newRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        newRef.current?.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  const close = () => {
    if (isMobile) setOpenMobile(false);
  };
  const current = (active: boolean) => (active ? ("page" as const) : undefined);
  const rows = SAMPLE_PLAYGROUNDS.rows;

  return (
    <Sidebar collapsible="icon">
      <SidebarHeader>
        <Link href="/studio" aria-label="Wisentry Studio home" className="flex h-11 items-center px-2" onClick={close}>
          <Image src="/brand/wisentry-logo-azure.svg" alt="Wisentry" width={120} height={28} unoptimized className="h-7 w-auto group-data-[collapsible=icon]:hidden" />
        </Link>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Studio">
          <SidebarGroup>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton
                  tooltip="New playground"
                  isActive={pathname === "/studio"}
                  render={<Link ref={newRef} href="/studio" aria-current={current(pathname === "/studio")} onClick={close} />}
                >
                  <SquarePenIcon aria-hidden />
                  <span>New playground</span>
                  <kbd aria-hidden className="ml-auto font-mono text-[11px] text-[#4a5878] group-data-[collapsible=icon]:hidden">Ctrl K</kbd>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {NAV.map(({ href, label, icon: Icon }) => {
                const active = pathname === href || pathname.startsWith(`${href}/`);
                return (
                  <SidebarMenuItem key={href}>
                    <SidebarMenuButton tooltip={label} isActive={active} render={<Link href={href} aria-current={current(active)} onClick={close} />}>
                      <Icon aria-hidden />
                      <span>{label}</span>
                    </SidebarMenuButton>
                    {href === "/studio/inbox" ? inboxBadge : null}
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
          <SidebarGroup className="group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel>Playgrounds</SidebarGroupLabel>
            {rows.length === 0 ? (
              <p className="px-2 text-sm text-[#4a5878]">No playgrounds yet. Start one above.</p>
            ) : (
              <SidebarMenu>
                {rows.map((row) => {
                  const href = `/studio/p/${row.id}`;
                  const active = pathname === href;
                  return (
                    <SidebarMenuItem key={row.id}>
                      <SidebarMenuButton isActive={active} render={<Link href={href} aria-current={current(active)} onClick={close} />}>
                        <span className="truncate">{row.title}</span>
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            )}
          </SidebarGroup>
        </nav>
      </SidebarContent>
    </Sidebar>
  );
}
