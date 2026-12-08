"use client";

import {
  IconBuilding,
  IconBuildings,
  IconCpu,
  IconInfoCircle,
  IconListDetails,
  IconUser,
  IconX,
} from "@tabler/icons-react";
import { ChevronRightIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentType,
  type ReactNode,
} from "react";
import { Avatar, AvatarFallback } from "@/components/shadcn/avatar";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/shadcn/collapsible";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  SidebarProvider,
  SidebarTrigger,
  useSidebar,
} from "@/components/shadcn/sidebar";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/shadcn/tooltip";
import { type ModelFilter, type RangeDays } from "@/lib/dashboard/data";
import { cn } from "@/lib/utils";
import "./dashboard.css";

type Filters = {
  model: ModelFilter;
  range: RangeDays;
  setModel: (model: ModelFilter) => void;
  setRange: (range: RangeDays) => void;
};

const FiltersContext = createContext<Filters | null>(null);

export function useDashFilters() {
  const value = useContext(FiltersContext);
  if (!value) throw new Error("useDashFilters must be used inside the dashboard");
  return value;
}

type OpenTabsApi = {
  openTabs: string[];
  openTab: (href: string) => void;
  closeTab: (href: string) => void;
};

const OpenTabsContext = createContext<OpenTabsApi | null>(null);

function useOpenTabs() {
  const value = useContext(OpenTabsContext);
  if (!value) throw new Error("useOpenTabs must be used inside the dashboard");
  return value;
}

const OPEN_TABS_KEY = "wisentry.dash.openTabs";

type NavLink = {
  href: string;
  title: string;
  exact?: boolean;
};

type SettingsItem = NavLink & {
  icon: ComponentType<{ className?: string }>;
};

const MAIN_NAV: NavLink[] = [
  { href: "/dashboard", title: "My board", exact: true },
  { href: "/dashboard/mentions", title: "Mentions" },
  { href: "/dashboard/answers", title: "Answers" },
  { href: "/dashboard/sources", title: "Sources" },
  { href: "/dashboard/searches", title: "Searches" },
  { href: "/dashboard/seo", title: "SEO" },
];

const SETTINGS_ITEMS: SettingsItem[] = [
  { href: "/dashboard/settings/brand", title: "Brand", icon: IconBuilding },
  { href: "/dashboard/settings/competitors", title: "Competitors", icon: IconBuildings },
  { href: "/dashboard/settings/prompts", title: "Prompts", icon: IconListDetails },
  { href: "/dashboard/settings/llms", title: "LLMs", icon: IconCpu },
];

function isActive(pathname: string, href: string, exact?: boolean) {
  return exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
}

function pageTitle(pathname: string) {
  for (const item of [...MAIN_NAV, ...SETTINGS_ITEMS]) {
    if (isActive(pathname, item.href, item.exact)) return item.title;
  }
  return "My board";
}

function DemoPill() {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-xs font-medium tracking-wider text-amber-700 uppercase" />
        }
      >
        <IconInfoCircle className="size-3" />
        Sample
      </TooltipTrigger>
      <TooltipContent>Sample data. Edits stay in this tab and are not saved.</TooltipContent>
    </Tooltip>
  );
}

function hrefWithQuery(href: string, search: string) {
  return search ? `${href}?${search}` : href;
}

function mainNavItemForPath(pathname: string) {
  return MAIN_NAV.find((item) => isActive(pathname, item.href, item.exact)) ?? null;
}

function readStoredTabs(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = sessionStorage.getItem(OPEN_TABS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const allowed = new Set(MAIN_NAV.map((item) => item.href));
    return parsed.filter((href): href is string => typeof href === "string" && allowed.has(href));
  } catch {
    return [];
  }
}

function AppSidebar({ sample }: { sample: boolean }) {
  const pathname = usePathname();
  const { setOpenMobile } = useSidebar();
  const { openTab } = useOpenTabs();
  const mainSectionOpen = MAIN_NAV.some((item) => isActive(pathname, item.href, item.exact));

  return (
    <Sidebar variant="inset" collapsible="icon">
      <SidebarHeader>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton
              size="lg"
              render={
                <Link
                  href="/dashboard"
                  onClick={() => {
                    openTab("/dashboard");
                    setOpenMobile(false);
                  }}
                />
              }
            >
              <Image src="/brand/wisentry-symbol-azure.svg" alt="" width={20} height={20} unoptimized className="!size-5" />
              <span className="truncate font-semibold">Wisentry</span>
              <span className="ml-auto group-data-[collapsible=icon]:hidden">
                {sample ? <DemoPill /> : null}
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarHeader>
      <SidebarContent>
        <nav aria-label="Dashboard">
          <SidebarGroup>
            <SidebarMenu>
              <Collapsible defaultOpen={mainSectionOpen} className="group/collapsible">
                <SidebarMenuItem>
                  <CollapsibleTrigger
                    render={<SidebarMenuButton tooltip="SEO and AI Search" />}
                  >
                    <span className="font-bold">SEO and AI Search</span>
                    <ChevronRightIcon className="ml-auto transition-transform group-data-open/collapsible:rotate-90" />
                  </CollapsibleTrigger>
                  <CollapsibleContent>
                    <SidebarMenuSub>
                      {MAIN_NAV.map((item) => {
                        const active = isActive(pathname, item.href, item.exact);
                        return (
                          <SidebarMenuSubItem key={item.href}>
                            <SidebarMenuSubButton
                              render={
                                <Link
                                  href={item.href}
                                  onClick={() => {
                                    openTab(item.href);
                                    setOpenMobile(false);
                                  }}
                                />
                              }
                              isActive={active}
                            >
                              <span>{item.title}</span>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        );
                      })}
                    </SidebarMenuSub>
                  </CollapsibleContent>
                </SidebarMenuItem>
              </Collapsible>
            </SidebarMenu>
          </SidebarGroup>
          <SidebarGroup>
            <SidebarGroupLabel>Settings</SidebarGroupLabel>
            <SidebarMenu>
              {SETTINGS_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = isActive(pathname, item.href, item.exact);
                return (
                  <SidebarMenuItem key={item.href}>
                    <SidebarMenuButton
                      render={<Link href={item.href} onClick={() => setOpenMobile(false)} />}
                      tooltip={item.title}
                      isActive={active}
                    >
                      <Icon />
                      <span>{item.title}</span>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                );
              })}
            </SidebarMenu>
          </SidebarGroup>
        </nav>
      </SidebarContent>
      <SidebarFooter>
        <SidebarMenu>
          <SidebarMenuItem>
            <SidebarMenuButton size="lg" className="pointer-events-none">
              <Avatar className="h-8 w-8 rounded-lg">
                <AvatarFallback className="rounded-lg bg-primary/10 text-primary">
                  <IconUser className="size-4" />
                </AvatarFallback>
              </Avatar>
              <span className="grid flex-1 text-left text-sm leading-tight">
                <span className="truncate font-medium">You</span>
                <span className="truncate text-xs">{sample ? "Sample session" : "Live session"}</span>
              </span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        </SidebarMenu>
      </SidebarFooter>
    </Sidebar>
  );
}

function SiteHeader({ title, sample }: { title: string; sample: boolean }) {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const { openTabs, closeTab } = useOpenTabs();
  const tabs = MAIN_NAV.filter((item) => openTabs.includes(item.href));

  return (
    <header className="sticky top-0 z-10 flex h-11 shrink-0 items-stretch border-b border-border bg-background">
      <div className="flex items-center border-r border-border px-2 sm:px-3">
        <SidebarTrigger className="cursor-pointer" />
      </div>
      {tabs.length > 0 ? (
        <div
          role="tablist"
          aria-label="Open sections"
          className="flex min-w-0 flex-1 items-stretch overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        >
          {tabs.map((item) => {
            const active = isActive(pathname, item.href, item.exact);
            return (
              <div
                key={item.href}
                className="group/tab relative flex shrink-0 items-stretch border-r border-border"
              >
                <Link
                  href={hrefWithQuery(item.href, search)}
                  role="tab"
                  aria-selected={active}
                  className={cn(
                    "flex items-center py-2 pr-1 pl-3 text-[12.5px] transition-colors",
                    active
                      ? "font-medium text-foreground after:absolute after:inset-x-3 after:bottom-0 after:h-0.5 after:rounded-full after:bg-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {item.title}
                </Link>
                <button
                  type="button"
                  aria-label={`Close ${item.title}`}
                  className={cn(
                    "mr-1.5 flex size-5 shrink-0 items-center justify-center self-center rounded-sm text-muted-foreground transition-opacity hover:bg-muted hover:text-foreground",
                    active ? "opacity-100" : "opacity-0 group-hover/tab:opacity-100 focus-visible:opacity-100",
                  )}
                  onClick={(event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    closeTab(item.href);
                  }}
                >
                  <IconX className="size-3.5" />
                </button>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 items-center px-3 text-sm font-medium">{title}</div>
      )}
      <div className="ml-auto hidden shrink-0 items-center border-l border-border px-4 text-xs text-muted-foreground sm:flex">
        {sample ? "Sample data" : "Live data"}
      </div>
    </header>
  );
}

/** `sample` (default true) shows the SAMPLE labels; the layout passes false only when the board reads live data (A2). */
export function DashboardShell({ children, sample = true }: { children: ReactNode; sample?: boolean }) {
  const pathname = usePathname();
  const router = useRouter();
  const search = useSearchParams();
  const searchString = search.toString();

  const [openTabs, setOpenTabs] = useState<string[]>([]);
  const [tabsReady, setTabsReady] = useState(false);

  useEffect(() => {
    // Read browser-only storage after mount so server and first client render match.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpenTabs(readStoredTabs());
    setTabsReady(true);
  }, []);

  useEffect(() => {
    if (!tabsReady) return;
    try {
      sessionStorage.setItem(OPEN_TABS_KEY, JSON.stringify(openTabs));
    } catch {
      // private mode / quota — ignore
    }
  }, [openTabs, tabsReady]);

  const openTab = useCallback((href: string) => {
    setOpenTabs((prev) => (prev.includes(href) ? prev : [...prev, href]));
  }, []);

  const closeTab = useCallback(
    (href: string) => {
      setOpenTabs((prev) => {
        const index = prev.indexOf(href);
        if (index < 0) return prev;
        const next = prev.filter((item) => item !== href);
        const closingActive = isActive(pathname, href, mainNavItemForPath(href)?.exact);
        if (closingActive) {
          const fallback = next[index - 1] ?? next[index] ?? null;
          router.push(fallback ? hrefWithQuery(fallback, searchString) : "/dashboard");
        }
        return next;
      });
    },
    [pathname, router, searchString],
  );

  const openTabsApi = useMemo<OpenTabsApi>(() => ({ openTabs, openTab, closeTab }), [openTabs, openTab, closeTab]);

  const model = (search.get("model") ?? "all") as ModelFilter;
  const rangeParam = Number(search.get("range"));
  const range: RangeDays = rangeParam === 7 || rangeParam === 90 ? rangeParam : 30;

  const filters = useMemo<Filters>(() => {
    const write = (key: string, value: string | null) => {
      const next = new URLSearchParams(search.toString());
      if (value == null) next.delete(key);
      else next.set(key, value);
      const qs = next.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    };
    return {
      model,
      range,
      setModel: (next) => write("model", next === "all" ? null : next),
      setRange: (next) => write("range", next === 30 ? null : String(next)),
    };
  }, [model, pathname, range, router, search]);

  const title = pageTitle(pathname);

  return (
    <FiltersContext.Provider value={filters}>
      <OpenTabsContext.Provider value={openTabsApi}>
        <TooltipProvider delay={0}>
          <div className="dash">
            <a
              href="#dashboard-main"
              className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-md focus:border focus:bg-background focus:px-4 focus:py-3 focus:text-foreground"
            >
              Skip to content
            </a>
            <SidebarProvider className="h-svh! min-h-0!">
              <AppSidebar sample={sample} />
              <SidebarInset
                id="dashboard-main"
                tabIndex={-1}
                className="outline-none md:overflow-clip md:border md:border-border/60 md:rounded-xl"
              >
                <SiteHeader title={title} sample={sample} />
                <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
                  <div className="@container/main flex min-w-0 flex-1 flex-col gap-2">
                    <div className="mx-auto flex w-full min-w-0 max-w-[1600px] flex-1 flex-col gap-4 p-4 md:gap-6 md:p-6">
                      {children}
                    </div>
                  </div>
                </div>
              </SidebarInset>
            </SidebarProvider>
          </div>
        </TooltipProvider>
      </OpenTabsContext.Provider>
    </FiltersContext.Provider>
  );
}
