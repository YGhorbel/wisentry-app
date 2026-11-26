import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OverviewView } from "@/components/dashboard/overview-view";
import { DashboardShell } from "@/components/dashboard/shell";
import { DEFAULT_WIDGET_IDS, WIDGET_REGISTRY } from "@/lib/dashboard/widget-registry";

/** A fresh browser starts on an empty board (H27 AF2). */
async function waitForBoard() {
  await waitFor(() => {
    expect(screen.getByText("Empty board")).toBeTruthy();
  });
}

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
});

beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
});

afterEach(cleanup);

describe("sample dashboard", () => {
  it("renders one overview heading and SEO and AI Search nav", () => {
    render(
      <DashboardShell>
        <OverviewView />
      </DashboardShell>,
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toContain("My board");
    const nav = screen.getByRole("navigation", { name: "Dashboard" });
    expect(within(nav).getByRole("button", { name: /SEO and AI Search/i })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "My board" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Mentions" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Answers" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Sources" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "Searches" })).toBeTruthy();
    expect(within(nav).getByRole("link", { name: "SEO" }).getAttribute("href")).toBe("/dashboard/seo");
    expect(screen.queryByRole("button", { name: /SEO and GEO/i })).toBeNull();
    expect(screen.getByText("Sample")).toBeTruthy();
  });

  it("opens a closable tab when a sidebar section is clicked", () => {
    render(
      <DashboardShell>
        <OverviewView />
      </DashboardShell>,
    );
    const nav = screen.getByRole("navigation", { name: "Dashboard" });
    fireEvent.click(within(nav).getByRole("link", { name: "Mentions" }));
    expect(screen.getByRole("tablist", { name: "Open sections" })).toBeTruthy();
    expect(screen.getByRole("tab", { name: "Mentions" })).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Close Mentions" }));
    expect(screen.queryByRole("tab", { name: "Mentions" })).toBeNull();
  });

  it("does not mention the old product name or a price", () => {
    const { container } = render(
      <DashboardShell>
        <OverviewView />
      </DashboardShell>,
    );
    expect(container.innerHTML).not.toMatch(/revnu/i);
    expect(container.textContent).not.toMatch(/\$/);
  });

  it("opens the widget library with Mentions and SEO widgets", async () => {
    render(
      <DashboardShell>
        <OverviewView />
      </DashboardShell>,
    );
    await waitForBoard();
    fireEvent.click(screen.getByRole("button", { name: /Add widget/i }));
    expect(screen.getByRole("heading", { name: /Widget library/i })).toBeTruthy();
    expect(screen.getAllByText(WIDGET_REGISTRY.landscape.title).length).toBeGreaterThan(0);
    expect(screen.getAllByText(WIDGET_REGISTRY.keywords.title).length).toBeGreaterThan(0);
  });

  it("adds and removes a widget from the library", async () => {
    render(
      <DashboardShell>
        <OverviewView />
      </DashboardShell>,
    );
    await waitForBoard();
    fireEvent.click(screen.getByRole("button", { name: /Add widget/i }));
    const addButtons = screen.getAllByRole("button", { name: /^Add$/i });
    expect(addButtons.length).toBeGreaterThan(0);
    fireEvent.click(addButtons[0]!);
    expect(screen.getAllByRole("button", { name: /Added · Remove/i }).length).toBeGreaterThan(0);
    fireEvent.click(screen.getAllByRole("button", { name: /Added · Remove/i })[0]!);
  });

  it("resets the board to the starter widget set", async () => {
    render(
      <DashboardShell>
        <OverviewView />
      </DashboardShell>,
    );
    await waitForBoard();
    fireEvent.click(screen.getByRole("button", { name: /Edit layout/i }));
    fireEvent.click(screen.getByRole("button", { name: /^Reset$/ }));
    fireEvent.click(screen.getByRole("button", { name: "Use the starter set" }));
    for (const id of DEFAULT_WIDGET_IDS) {
      expect(screen.getAllByText(WIDGET_REGISTRY[id].title).length).toBeGreaterThan(0);
    }
  });
});
