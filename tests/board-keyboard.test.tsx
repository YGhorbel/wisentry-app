import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OverviewView } from "@/components/dashboard/overview-view";
import { DashboardShell } from "@/components/dashboard/shell";
import { BOARD_STORAGE_KEY, parseStoredBoard, serializeBoard, starterBoardState, type LayoutItem } from "@/lib/dashboard/board-layout";
import type { WidgetId } from "@/lib/dashboard/widget-registry";

// Board keyboard editing (issue #246 B7, section 2.4): a "Move and resize" menu per widget, arrows and Shift+arrows on the
// focused handle, Escape cancels, and every change is announced in a polite live region.

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

const widthDescriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
beforeAll(() => {
  class Observer {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  window.ResizeObserver = Observer as unknown as typeof ResizeObserver;
  window.matchMedia = ((query: string) => ({ matches: false, media: query, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
  // jsdom has no layout: give the grid a desktop width so the lg breakpoint (12 columns) is active.
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 1280 });
});
afterAll(() => {
  if (widthDescriptor) Object.defineProperty(HTMLElement.prototype, "clientWidth", widthDescriptor);
});
beforeEach(() => {
  sessionStorage.clear();
  localStorage.clear();
  localStorage.setItem(BOARD_STORAGE_KEY, serializeBoard(starterBoardState()));
});
afterEach(cleanup);

function openMenu(trigger: HTMLElement) {
  for (const ev of ["pointerDown", "mouseDown", "pointerUp", "mouseUp", "click"] as const) fireEvent[ev](trigger, { button: 0, pointerType: "mouse" });
}
const announcer = () => document.querySelector<HTMLElement>("[data-slot=board-announcer]")!;
const said = () => announcer().textContent?.trim();
function stored(id: WidgetId): LayoutItem | undefined {
  const raw = localStorage.getItem(BOARD_STORAGE_KEY);
  return raw ? parseStoredBoard(raw)?.layouts?.lg?.find((item) => item.i === id) : undefined;
}

async function renderEditing() {
  render(
    <DashboardShell>
      <OverviewView />
    </DashboardShell>,
  );
  fireEvent.click(await screen.findByRole("button", { name: /Edit layout/i }));
  await screen.findByRole("button", { name: "Move and resize KPI cards" });
}

// Each test renders the whole board (react-grid-layout and the 7 starter widgets) in edit mode; that render work, not
// a timer, is the cost. Alone a test takes 0.1 to 0.8 s, but with the whole suite in parallel on a loaded host it
// takes 2 to 5+ s, so these tests get 15 s.
const BOARD = { timeout: 15_000 };

describe("board keyboard editing: the live region", BOARD, () => {
  it("is one polite, atomic region, empty until something changes", async () => {
    await renderEditing();
    const region = announcer();
    expect(region.getAttribute("aria-live")).toBe("polite");
    expect(region.getAttribute("aria-atomic")).toBe("true");
    expect(said()).toBe("");
    expect(document.querySelectorAll("[data-slot=board-announcer]")).toHaveLength(1);
  });
});

describe("board keyboard editing: the Move and resize menu", BOARD, () => {
  it("is offered only in edit mode, once per widget", async () => {
    render(
      <DashboardShell>
        <OverviewView />
      </DashboardShell>,
    );
    await screen.findByRole("button", { name: /Edit layout/i });
    expect(screen.queryByRole("button", { name: /^Move and resize/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Edit layout/i }));
    expect(await screen.findAllByRole("button", { name: /^Move and resize/ })).toHaveLength(7);
  });

  it("lists the eight actions", async () => {
    await renderEditing();
    await act(async () => openMenu(screen.getByRole("button", { name: "Move and resize Competitive landscape" })));
    for (const name of ["Move up", "Move down", "Move left", "Move right", "Wider", "Narrower", "Taller", "Shorter"]) {
      expect(await screen.findByRole("menuitem", { name })).toBeTruthy();
    }
  });

  it("Move up changes the layout, saves it and announces the new place", async () => {
    await renderEditing();
    await act(async () => openMenu(screen.getByRole("button", { name: "Move and resize Competitive landscape" })));
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Move up" })); });
    await waitFor(() => expect(said()).toBe("Competitive landscape moved to row 1, column 1"));
    await waitFor(() => expect(stored("landscape")).toMatchObject({ x: 0, y: 0 }));
    expect(stored("kpis")).toMatchObject({ y: 5 });
  });

  it("Wider resizes and announces the size", async () => {
    await renderEditing();
    await act(async () => openMenu(screen.getByRole("button", { name: "Move and resize Citation performance" })));
    await act(async () => { fireEvent.click(await screen.findByRole("menuitem", { name: "Wider" })); });
    await waitFor(() => expect(said()).toBe("Citation performance resized to 5 columns wide, 4 rows tall"));
    await waitFor(() => expect(stored("citations")).toMatchObject({ w: 5 }));
  });

  it("disables the actions that cannot happen", async () => {
    await renderEditing();
    await act(async () => openMenu(screen.getByRole("button", { name: "Move and resize KPI cards" })));
    const up = await screen.findByRole("menuitem", { name: "Move up" });
    expect(up.getAttribute("aria-disabled")).toBe("true");
    expect(screen.getByRole("menuitem", { name: "Move down" }).getAttribute("aria-disabled")).not.toBe("true");
  });
});

describe("board keyboard editing: the handle", BOARD, () => {
  const handle = (title: string) => screen.getByRole("button", { name: `Drag ${title}` });

  it("tells keyboard users which keys it takes", async () => {
    await renderEditing();
    const id = handle("KPI cards").getAttribute("aria-describedby");
    expect(id && document.getElementById(id)?.textContent).toMatch(/arrow keys move.*Shift.*resize.*Escape/i);
  });

  it("arrow keys move, keep focus on the handle and announce", async () => {
    await renderEditing();
    const grip = handle("Competitive landscape");
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowUp" });
    await waitFor(() => expect(said()).toBe("Competitive landscape moved to row 1, column 1"));
    expect(document.activeElement).toBe(handle("Competitive landscape"));
    await waitFor(() => expect(stored("landscape")).toMatchObject({ y: 0 }));
  });

  it("Shift+arrows resize", async () => {
    await renderEditing();
    const grip = handle("SEO performance");
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowDown", shiftKey: true });
    await waitFor(() => expect(said()).toBe("SEO performance resized to 6 columns wide, 5 rows tall"));
    await waitFor(() => expect(stored("seo")).toMatchObject({ w: 6, h: 5 }));
  });

  it("says so when a widget cannot go further, and changes nothing", async () => {
    await renderEditing();
    const grip = handle("KPI cards");
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowUp" });
    await waitFor(() => expect(said()).toBe("KPI cards cannot move up"));
    expect(stored("kpis")).toMatchObject({ x: 0, y: 0, w: 12, h: 5 });
  });

  it("Escape cancels the keyboard changes and announces it", async () => {
    await renderEditing();
    const grip = handle("SEO performance");
    grip.focus();
    fireEvent.keyDown(grip, { key: "ArrowRight" });
    await waitFor(() => expect(said()).toBe("SEO performance moved to row 11, column 6"));
    fireEvent.keyDown(handle("SEO performance"), { key: "ArrowRight", shiftKey: true });
    await waitFor(() => expect(said()).toBe("SEO performance resized to 7 columns wide, 4 rows tall"));
    fireEvent.keyDown(handle("SEO performance"), { key: "Escape" });
    await waitFor(() => expect(said()).toBe("Changes cancelled. SEO performance is back at row 11, column 5"));
    await waitFor(() => expect(stored("seo")).toMatchObject({ x: 4, y: 10, w: 6, h: 4 }));
    expect(document.activeElement).toBe(handle("SEO performance"));
  });

  it("Escape with nothing to cancel changes nothing", async () => {
    await renderEditing();
    const grip = handle("SEO performance");
    grip.focus();
    fireEvent.keyDown(grip, { key: "Escape" });
    expect(said()).toBe("");
  });
});

describe("board keyboard editing: the remove button", BOARD, () => {
  it("is 44px below md and 32px from md, with a name", async () => {
    await renderEditing();
    const remove = screen.getByRole("button", { name: "Remove KPI cards" });
    const classes = remove.className.split(/\s+/);
    expect(classes).toContain("size-11");
    expect(classes).toContain("md:size-8");
  });

  it("still removes the widget from the keyboard", async () => {
    await renderEditing();
    fireEvent.click(screen.getByRole("button", { name: "Remove KPI cards" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "Move and resize KPI cards" })).toBeNull());
  });
});
