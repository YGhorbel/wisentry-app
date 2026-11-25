import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OverviewView } from "@/components/dashboard/overview-view";
import { DashboardShell } from "@/components/dashboard/shell";
import { BOARD_STORAGE_KEY, serializeBoard, starterBoardState } from "@/lib/dashboard/board-layout";
import { WIDGET_GROUPS } from "@/lib/dashboard/widget-registry";

/** `/dashboard?group=<id>`: the board opens the widget library on that group once it has loaded. */

const nav = vi.hoisted(() => {
  const replace = vi.fn();
  return { query: "", replace, router: { replace, push: vi.fn() } };
});

// The app router is one stable object; the mock keeps that.
vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(nav.query),
  useRouter: () => nav.router,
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
  nav.replace.mockReset();
});

afterEach(cleanup);

const cited = WIDGET_GROUPS.find((g) => g.id === "cited")!;

function renderBoard(query: string, { starter = false } = {}) {
  nav.query = query;
  if (starter) localStorage.setItem(BOARD_STORAGE_KEY, serializeBoard(starterBoardState()));
  return render(
    <DashboardShell>
      <OverviewView />
    </DashboardShell>,
  );
}

function back() {
  return screen.getByRole("button", { name: /Back to groups/ });
}

describe("dashboard ?group= deep link", () => {
  it("opens the sheet only after the board is ready", async () => {
    renderBoard(`group=${cited.id}`);
    expect(screen.queryByRole("dialog")).toBeNull();
    await screen.findByRole("dialog");
  });

  it("opens on the All tab with the group open and focus on Back, described by the group heading", async () => {
    renderBoard(`group=${cited.id}`);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("tab", { name: "All" }).getAttribute("aria-selected")).toBe("true");
    expect(within(dialog).getByRole("list", { name: cited.label })).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(back()));
    const heading = within(dialog).getByRole("heading", { level: 3, name: cited.label });
    expect(back().getAttribute("aria-describedby")).toBe(heading.id);
    expect(heading.id).not.toBe("");
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("keeps Back to groups working inside the deep-linked sheet", async () => {
    renderBoard(`group=${cited.id}`);
    await screen.findByRole("dialog");
    fireEvent.click(back());
    const tiles = screen.getByRole("list", { name: "Widget groups" });
    await waitFor(() => expect(document.activeElement).toBe(within(tiles).getByRole("button", { name: new RegExp(`^${cited.label.replace("?", "\\?")}`) })));
  });

  it.each(["nope", "", "CITED"])("opens the group tiles for %j, focuses the first tile and removes the param", async (raw) => {
    renderBoard(`group=${raw}&range=7`);
    const dialog = await screen.findByRole("dialog");
    const tiles = within(dialog).getByRole("list", { name: "Widget groups" });
    await waitFor(() => expect(document.activeElement).toBe(within(tiles).getAllByRole("button")[0]));
    expect(within(dialog).queryByRole("alert")).toBeNull();
    await waitFor(() => expect(nav.replace).toHaveBeenCalledWith("/dashboard?range=7", { scroll: false }));
  });

  it("on close moves focus to Open library on an empty board and removes the param", async () => {
    renderBoard(`group=${cited.id}`);
    await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /Open library/ })));
    expect(nav.replace).toHaveBeenCalledWith("/dashboard", { scroll: false });
  });

  it("on close moves focus to Add widget when the board has widgets", async () => {
    renderBoard(`group=${cited.id}&model=all`, { starter: true });
    await screen.findByRole("dialog");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Close" }));
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole("button", { name: /Add widget/ })));
    expect(nav.replace).toHaveBeenCalledWith("/dashboard?model=all", { scroll: false });
  });

  it("does not open the sheet without the param", async () => {
    renderBoard("");
    await screen.findByRole("button", { name: /Open library/ });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("turns the sheet slide off under reduced motion", async () => {
    renderBoard(`group=${cited.id}`);
    const dialog = await screen.findByRole("dialog");
    expect(dialog.className).toContain("motion-reduce:transition-none");
  });

  it("keeps one h1 with the sheet open", async () => {
    renderBoard(`group=${cited.id}`);
    await screen.findByRole("dialog");
    expect(document.querySelectorAll("h1")).toHaveLength(1);
  });
});
