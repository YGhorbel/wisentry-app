import {
  ActivityIcon,
  BuildingIcon,
  CalendarClockIcon,
  ChartColumnIcon,
  CpuIcon,
  InboxIcon,
  LayoutGridIcon,
  ListIcon,
  PlugIcon,
  SettingsIcon,
  SquarePenIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react";

/**
 * The app IA from issue #246 section 2.1: one sidebar for Board (`/dashboard`) and Studio (`/studio`). URLs are unchanged.
 * Pure data and helpers, so the shell, the header and the tests read one source.
 */
export type NavItem = {
  href: string;
  label: string;
  icon?: LucideIcon;
  /** Only this exact path is the item; otherwise nested paths count too. */
  exact?: boolean;
  /** Extra path prefixes that highlight the item (never `aria-current`, which is for the item's own page). */
  also?: readonly string[];
};

export const MAIN_ITEMS: readonly NavItem[] = [
  { href: "/studio", label: "Ask", icon: SquarePenIcon, exact: true },
  { href: "/studio/inbox", label: "Inbox", icon: InboxIcon },
  { href: "/dashboard", label: "Board", icon: LayoutGridIcon, exact: true },
];

/** "SEO and AI Search" became "Insights" until the founder settles the IA question (issue #246, open question 1). */
export const INSIGHTS_LABEL = "Insights";
export const INSIGHTS_ICON = ChartColumnIcon;
export const INSIGHT_ITEMS: readonly NavItem[] = [
  { href: "/dashboard/mentions", label: "Mentions" },
  { href: "/dashboard/answers", label: "Answers" },
  { href: "/dashboard/sources", label: "Sources" },
  { href: "/dashboard/searches", label: "Searches" },
  { href: "/studio/claims", label: "AI claims" },
  { href: "/studio/gaps", label: "AI gaps" },
  { href: "/dashboard/seo", label: "SEO" },
];

export const ACTIVITY_ITEMS: readonly NavItem[] = [
  { href: "/studio/runs", label: "Runs", icon: ActivityIcon },
  { href: "/studio/scheduled", label: "Scheduled", icon: CalendarClockIcon },
];

export const PLUGINS_ITEM: NavItem = { href: "/studio/plugins", label: "Plugins", icon: PlugIcon };
export const SETTINGS_ITEM: NavItem = { href: "/studio/settings", label: "Settings", icon: SettingsIcon, also: ["/dashboard/settings"] };

/** The board settings pages, listed under Settings so they stay one click away (the single settings sub-nav is a later brick). */
export const SETTINGS_ITEMS: readonly NavItem[] = [
  { href: "/dashboard/settings/brand", label: "Brand", icon: BuildingIcon },
  { href: "/dashboard/settings/competitors", label: "Competitors", icon: UsersIcon },
  { href: "/dashboard/settings/prompts", label: "Prompts", icon: ListIcon },
  { href: "/dashboard/settings/llms", label: "LLMs", icon: CpuIcon },
];

export const RECENT_PLAYGROUNDS = 5;

const under = (pathname: string, href: string) => pathname === href || pathname.startsWith(`${href}/`);

/** True when `pathname` is the item's page (or one nested under it, unless `exact`). Drives `aria-current="page"`. */
export function isNavActive(pathname: string, item: Pick<NavItem, "href" | "exact">): boolean {
  return item.exact ? pathname === item.href : under(pathname, item.href);
}

/** True when the item should look selected: its own page, or one of its `also` prefixes. */
export function isNavHighlighted(pathname: string, item: NavItem): boolean {
  return isNavActive(pathname, item) || (item.also ?? []).some((p) => under(pathname, p));
}

/** The header's plain-text page name. The page keeps its own h1. */
export function pageTitle(pathname: string): string {
  if (under(pathname, "/studio/p")) return "Playground";
  if (under(pathname, SETTINGS_ITEM.href) || under(pathname, "/dashboard/settings")) return SETTINGS_ITEM.label;
  for (const item of [...MAIN_ITEMS, ...INSIGHT_ITEMS, ...ACTIVITY_ITEMS, PLUGINS_ITEM]) {
    if (isNavActive(pathname, item)) return item.label;
  }
  return under(pathname, "/dashboard") ? "Board" : "Ask";
}
