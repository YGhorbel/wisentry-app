"use client";

import { ChevronRightIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/shadcn/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuAction,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/shadcn/sidebar";
import { SAMPLE_PLAYGROUNDS } from "@/lib/studio";
import { AccountMenu } from "./AccountMenu";
import type { DataMode } from "./AppHeader";
import {
  ACTIVITY_ITEMS,
  INSIGHTS_ICON,
  INSIGHTS_LABEL,
  INSIGHT_ITEMS,
  MAIN_ITEMS,
  PLUGINS_ITEM,
  RECENT_PLAYGROUNDS,
  SETTINGS_ITEM,
  SETTINGS_ITEMS,
  isNavActive,
  isNavHighlighted,
  type NavItem,
} from "./nav";
import { ProjectSwitcher } from "./ProjectSwitcher";

export type AppSidebarProps = {
  /** The count badge for the Inbox item (Studio's InboxBadge). */
  inboxBadge?: ReactNode;
  /** The footer account slot; defaults to an account menu without Sign out. */
  account?: ReactNode;
  projectName?: string;
  /** When the area reads live data, the sample playground rows are not shown. */
  dataMode?: DataMode;
};

const current = (active: boolean) => (active ? ("page" as const) : undefined);
const SETTINGS_PREFIXES = [SETTINGS_ITEM.href, ...(SETTINGS_ITEM.also ?? [])];

/**
 * The one sidebar for Board and Studio (issue #246, IA 2.1). Every link marks its own page with `aria-current`;
 * Ctrl or Cmd+K focuses Ask (opening the drawer first on a phone), and a link click closes the phone drawer.
 */
export function AppSidebar({ inboxBadge, account, projectName = "Sample", dataMode }: AppSidebarProps = {}) {
  const pathname = usePathname() ?? "";
  const { isMobile, openMobile, setOpenMobile } = useSidebar();
  const askRef = useRef<HTMLAnchorElement>(null);
  const [focusAsk, setFocusAsk] = useState(false);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "k") return;
      event.preventDefault();
      if (isMobile && !openMobile) {
        setOpenMobile(true);
        setFocusAsk(true);
      } else askRef.current?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [isMobile, openMobile, setOpenMobile]);

  useEffect(() => {
    if (!focusAsk || !openMobile) return;
    const id = requestAnimationFrame(() => {
      askRef.current?.focus();
      setFocusAsk(false);
    });
    return () => cancelAnimationFrame(id);
  }, [focusAsk, openMobile]);

  const close = () => {
    if (isMobile) setOpenMobile(false);
  };

  const navLink = (item: NavItem) => (
    <Link href={item.href} aria-current={current(isNavActive(pathname, item))} onClick={close} />
  );

  const menuItem = (item: NavItem, after?: ReactNode) => {
    const Icon = item.icon;
    return (
      <SidebarMenuItem key={item.href}>
        <SidebarMenuButton tooltip={item.label} isActive={isNavHighlighted(pathname, item)} render={navLink(item)}>
          {Icon ? <Icon aria-hidden /> : null}
          <span>{item.label}</span>
        </SidebarMenuButton>
        {after}
      </SidebarMenuItem>
    );
  };

  const subItem = (item: NavItem) => {
    const Icon = item.icon;
    return (
      <SidebarMenuSubItem key={item.href}>
        <SidebarMenuSubButton isActive={isNavActive(pathname, item)} render={navLink(item)}>
          {Icon ? <Icon aria-hidden /> : null}
          <span>{item.label}</span>
        </SidebarMenuSubButton>
      </SidebarMenuSubItem>
    );
  };

  const [ask, inbox, board] = MAIN_ITEMS as [NavItem, NavItem, NavItem];
  const AskIcon = ask.icon!;
  const rows = dataMode?.mode === "live" ? [] : SAMPLE_PLAYGROUNDS.rows.slice(0, RECENT_PLAYGROUNDS);
  const inSettings = SETTINGS_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const InsightsIcon = INSIGHTS_ICON;
  const SettingsIcon = SETTINGS_ITEM.icon!;

  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <Link href="/studio" aria-label="Wisentry home" className="flex h-11 items-center px-2" onClick={close}>
          <Image src="/brand/wisentry-logo-azure.svg" alt="" width={120} height={28} unoptimized className="h-7 w-auto group-data-[collapsible=icon]:hidden" />
          <Image src="/brand/wisentry-symbol-azure.svg" alt="" width={20} height={20} unoptimized className="hidden size-5 group-data-[collapsible=icon]:block" />
        </Link>
        <ProjectSwitcher name={projectName} />
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="App" className="flex min-h-0 flex-1 flex-col">
          <SidebarGroup>
            <SidebarMenu>
              <SidebarMenuItem>
                <SidebarMenuButton tooltip={ask.label} isActive={isNavActive(pathname, ask)} render={<Link ref={askRef} href={ask.href} aria-current={current(isNavActive(pathname, ask))} onClick={close} />}>
                  <AskIcon aria-hidden />
                  <span>{ask.label}</span>
                  <kbd aria-hidden className="ml-auto font-mono text-[11px] text-(--app-text-muted) group-data-[collapsible=icon]:hidden">Ctrl K</kbd>
                </SidebarMenuButton>
              </SidebarMenuItem>
              {menuItem(inbox, inboxBadge)}
              {menuItem(board)}
              <Collapsible defaultOpen render={<SidebarMenuItem />} className="group/collapsible">
                <CollapsibleTrigger render={<SidebarMenuButton tooltip={INSIGHTS_LABEL} />}>
                  <InsightsIcon aria-hidden />
                  <span>{INSIGHTS_LABEL}</span>
                  <ChevronRightIcon aria-hidden className="ml-auto transition-transform group-data-open/collapsible:rotate-90 motion-reduce:transition-none" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <SidebarMenuSub>{INSIGHT_ITEMS.map(subItem)}</SidebarMenuSub>
                </CollapsibleContent>
              </Collapsible>
            </SidebarMenu>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>Activity</SidebarGroupLabel>
            <SidebarMenu>{ACTIVITY_ITEMS.map((item) => menuItem(item))}</SidebarMenu>
          </SidebarGroup>
          <SidebarGroup className="group-data-[collapsible=icon]:hidden">
            <SidebarGroupLabel>Playgrounds</SidebarGroupLabel>
            {rows.length === 0 ? (
              <p className="px-2 text-sm text-(--app-text-muted)">No playgrounds yet. Start one above.</p>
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
          <SidebarGroup className="mt-auto">
            <SidebarMenu>
              {menuItem(PLUGINS_ITEM)}
              <Collapsible defaultOpen={inSettings} render={<SidebarMenuItem />} className="group/settings">
                <SidebarMenuButton tooltip={SETTINGS_ITEM.label} isActive={isNavHighlighted(pathname, SETTINGS_ITEM)} render={navLink(SETTINGS_ITEM)}>
                  <SettingsIcon aria-hidden />
                  <span>{SETTINGS_ITEM.label}</span>
                </SidebarMenuButton>
                <CollapsibleTrigger render={<SidebarMenuAction aria-label="Board settings" />}>
                  <ChevronRightIcon aria-hidden className="transition-transform group-data-open/settings:rotate-90 motion-reduce:transition-none" />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <SidebarMenuSub>{SETTINGS_ITEMS.map(subItem)}</SidebarMenuSub>
                </CollapsibleContent>
              </Collapsible>
            </SidebarMenu>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>{account ?? <AccountMenu signOut={false} />}</SidebarFooter>
    </Sidebar>
  );
}
