import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountMenu } from "@/components/app/shell/AccountMenu";
import { AppShell } from "@/components/app/shell/AppShell";
import { isNavActive, pageTitle } from "@/components/app/shell/nav";
import { SAMPLE_PLAYGROUNDS } from "@/lib/studio";

// One AppShell for Board and Studio (issue #246 B4, IA 2.1, checks 2.5.9 and 2.5.10).

let pathname = "/dashboard";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
}));

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
});
beforeEach(() => {
  pathname = "/dashboard";
  sessionStorage.clear();
});
afterEach(cleanup);

const nav = () => screen.getByRole("navigation", { name: "App" });
const link = (name: string) => within(nav()).getByRole("link", { name });
function openMenu(trigger: HTMLElement) {
  for (const ev of ["pointerDown", "mouseDown", "pointerUp", "mouseUp", "click"] as const) fireEvent[ev](trigger, { button: 0, pointerType: "mouse" });
}

describe("AppShell landmarks", () => {
  it("has one main, a skip link to it, and the sidebar nav labelled App", () => {
    render(<AppShell dataMode={{ mode: "sample" }}><h1>Board</h1></AppShell>);
    expect(screen.getAllByRole("main")).toHaveLength(1);
    const main = screen.getByRole("main");
    expect(main.id).toBe("app-main");
    expect(main.getAttribute("tabindex")).toBe("-1");
    expect(screen.getByRole("link", { name: "Skip to content" }).getAttribute("href")).toBe("#app-main");
    expect(nav()).toBeTruthy();
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });

  it("shows the skip link on focus: no bare sr-only class, which the unlayered globals.css rule would pin", () => {
    // globals.css `.sr-only` is outside any layer, so it beats Tailwind's `focus:not-sr-only`. `not-focus:sr-only` is a
    // different class, so the link is hidden only while it is not focused (the same fix as the onboarding frame, B6).
    render(<AppShell dataMode={{ mode: "sample" }}><h1>Board</h1></AppShell>);
    const classes = screen.getByRole("link", { name: "Skip to content" }).className.split(/\s+/);
    expect(classes).not.toContain("sr-only");
    expect(classes).not.toContain("focus:not-sr-only");
    expect(classes).toContain("not-focus:sr-only");
    expect(classes).toContain("focus:fixed");
  });

  it("puts the header outside main, with the page title as plain text, not a heading", () => {
    pathname = "/dashboard/mentions";
    render(<AppShell dataMode={{ mode: "sample" }}><h1>Mentions</h1></AppShell>);
    const header = screen.getByRole("banner");
    expect(screen.getByRole("main").contains(header)).toBe(false);
    expect(within(header).getByText("Mentions").tagName).not.toMatch(/^H\d$/);
    expect(within(header).getByRole("button", { name: /toggle sidebar/i })).toBeTruthy();
  });
});

describe("AppShell navigation (IA 2.1)", () => {
  it("links Board and Studio both ways, from either area", () => {
    for (const at of ["/dashboard", "/studio"]) {
      pathname = at;
      render(<AppShell><p>x</p></AppShell>);
      expect(link("Ask").getAttribute("href")).toBe("/studio");
      expect(link("Board").getAttribute("href")).toBe("/dashboard");
      expect(link("Inbox").getAttribute("href")).toBe("/studio/inbox");
      cleanup();
    }
  });

  it("lists the Insights, Activity, playground and footer items with their routes", () => {
    render(<AppShell><p>x</p></AppShell>);
    expect(within(nav()).getByRole("button", { name: "Insights" }).getAttribute("aria-expanded")).toBe("true");
    const routes: Record<string, string> = {
      Mentions: "/dashboard/mentions", Answers: "/dashboard/answers", Sources: "/dashboard/sources", Searches: "/dashboard/searches",
      "AI claims": "/studio/claims", "AI gaps": "/studio/gaps", SEO: "/dashboard/seo",
      Runs: "/studio/runs", Scheduled: "/studio/scheduled", Plugins: "/studio/plugins", Settings: "/studio/settings",
    };
    for (const [name, href] of Object.entries(routes)) expect(link(name).getAttribute("href")).toBe(href);
    for (const row of SAMPLE_PLAYGROUNDS.rows.slice(0, 5)) expect(link(row.title).getAttribute("href")).toBe(`/studio/p/${row.id}`);
    expect(screen.queryByRole("button", { name: /SEO and AI Search/i })).toBeNull();
  });

  it("marks exactly the current route with aria-current", () => {
    const cases: [string, string][] = [
      ["/dashboard", "Board"], ["/studio", "Ask"], ["/dashboard/mentions", "Mentions"], ["/studio/claims", "AI claims"],
      ["/studio/runs", "Runs"], ["/studio/settings", "Settings"], ["/dashboard/settings/brand", "Brand"],
    ];
    for (const [at, name] of cases) {
      pathname = at;
      render(<AppShell><p>x</p></AppShell>);
      expect(link(name).getAttribute("aria-current")).toBe("page");
      const current = within(nav()).getAllByRole("link").filter((a) => a.getAttribute("aria-current") === "page");
      expect(current).toHaveLength(1);
      cleanup();
    }
  });

  it("keeps the dashboard settings pages reachable under Settings", () => {
    pathname = "/dashboard/settings/prompts";
    render(<AppShell><p>x</p></AppShell>);
    for (const [name, slug] of [["Brand", "brand"], ["Competitors", "competitors"], ["Prompts", "prompts"], ["LLMs", "llms"]]) {
      expect(link(name).getAttribute("href")).toBe(`/dashboard/settings/${slug}`);
    }
  });

  it("Ctrl+K focuses Ask", () => {
    render(<AppShell><p>x</p></AppShell>);
    fireEvent.keyDown(document, { key: "k", ctrlKey: true });
    expect(document.activeElement).toBe(link("Ask"));
  });

  it("puts the inbox badge on the Inbox item", () => {
    render(<AppShell inboxBadge={<span data-testid="badge">3</span>}><p>x</p></AppShell>);
    expect(screen.getByTestId("badge").closest("li")).toBe(link("Inbox").closest("li"));
  });

  it("has no tab strip and no open-tabs storage", () => {
    render(<AppShell dataMode={{ mode: "sample" }}><p>x</p></AppShell>);
    fireEvent.click(link("Mentions"));
    expect(screen.queryByRole("tablist")).toBeNull();
    expect(sessionStorage.getItem("wisentry.dash.openTabs")).toBeNull();
  });

  it("points the logo at the unmodified azure file and links it to Ask", () => {
    render(<AppShell><p>x</p></AppShell>);
    const img = document.querySelector("img[src*='wisentry-logo-azure']");
    expect(img?.getAttribute("src")).toContain("/brand/wisentry-logo-azure.svg");
    expect(img?.closest("a")?.getAttribute("href")).toBe("/studio");
  });
});

describe("AppShell data mode badge (2.5 check 9)", () => {
  const hiddenClass = /(^|\s)(hidden|sm:|md:hidden|max-sm:hidden)/;
  it("shows Sample data in the header, never inside a responsive-hidden wrapper", () => {
    render(<AppShell dataMode={{ mode: "sample" }}><p>x</p></AppShell>);
    const header = screen.getByRole("banner");
    const badge = within(header).getByText("Sample data");
    for (let el: HTMLElement | null = badge; el && el !== header.parentElement; el = el.parentElement) {
      expect(el.className).not.toMatch(hiddenClass);
    }
  });

  it("shows Live with the date when live, and no sample words anywhere in the chrome", () => {
    render(<AppShell dataMode={{ mode: "live", asOf: "2026-11-10T08:00:00Z" }} projectName="Acme"><p>x</p></AppShell>);
    expect(within(screen.getByRole("banner")).getByText("Live, updated 10 Nov 2026")).toBeTruthy();
    expect(screen.queryByText(/sample/i)).toBeNull();
  });

  it("shows no badge when the area leaves the mode to each page", () => {
    pathname = "/studio";
    render(<AppShell><p>x</p></AppShell>);
    expect(within(screen.getByRole("banner")).queryByText(/Sample data|^Live/)).toBeNull();
  });
});

describe("project switcher and account menu", () => {
  it("shows the one project and lists it when opened", async () => {
    render(<AppShell projectName="Sample"><p>x</p></AppShell>);
    const trigger = screen.getByRole("button", { name: "Project: Sample" });
    await act(async () => openMenu(trigger));
    expect(await screen.findByRole("menuitem", { name: /Sample/ })).toBeTruthy();
  });

  it("Sign out posts to /api/auth/logout", async () => {
    render(<AppShell account={<AccountMenu signOut />}><p>x</p></AppShell>);
    const form = document.querySelector("form#app-signout") as HTMLFormElement;
    expect(form.getAttribute("method")).toBe("post");
    expect(form.getAttribute("action")).toBe("/api/auth/logout");
    const submitted = vi.fn((e: Event) => e.preventDefault());
    form.addEventListener("submit", submitted);
    await act(async () => openMenu(screen.getByRole("button", { name: "Account" })));
    const item = await screen.findByRole("menuitem", { name: "Sign out" });
    expect(item.getAttribute("type")).toBe("submit");
    expect(item.getAttribute("form")).toBe("app-signout");
    await act(async () => { fireEvent.click(item); });
    expect(submitted).toHaveBeenCalledTimes(1);
  });

  it("offers no Sign out when sign-in is not configured, but keeps Settings", async () => {
    render(<AppShell account={<AccountMenu signOut={false} />}><p>x</p></AppShell>);
    expect(document.querySelector("form#app-signout")).toBeNull();
    await act(async () => openMenu(screen.getByRole("button", { name: "Account" })));
    expect(await screen.findByRole("menuitem", { name: "Settings" })).toBeTruthy();
    expect(screen.queryByRole("menuitem", { name: "Sign out" })).toBeNull();
  });
});

describe("nav helpers", () => {
  it("matches exact and nested routes", () => {
    expect(isNavActive("/studio", { href: "/studio", exact: true })).toBe(true);
    expect(isNavActive("/studio/runs", { href: "/studio", exact: true })).toBe(false);
    expect(isNavActive("/dashboard/mentions/x", { href: "/dashboard/mentions" })).toBe(true);
    expect(isNavActive("/dashboard/mentionsx", { href: "/dashboard/mentions" })).toBe(false);
  });

  it("names each page for the header", () => {
    expect(pageTitle("/dashboard")).toBe("Board");
    expect(pageTitle("/studio")).toBe("Ask");
    expect(pageTitle("/studio/p/pg_1")).toBe("Playground");
    expect(pageTitle("/dashboard/settings/llms")).toBe("Settings");
    expect(pageTitle("/studio/inbox")).toBe("Inbox");
  });
});
