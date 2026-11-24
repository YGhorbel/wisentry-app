import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OverviewView } from "@/components/dashboard/overview-view";
import { DashboardShell } from "@/components/dashboard/shell";
import { BOARD_STORAGE_KEY, COLS, LEGACY_BOARD_V3, packWidgets } from "@/lib/dashboard/board-layout";
import { DEFAULT_WIDGET_IDS, WIDGET_REGISTRY } from "@/lib/dashboard/widget-registry";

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
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function renderBoard() {
  return render(
    <DashboardShell>
      <OverviewView />
    </DashboardShell>,
  );
}
const stored = () => JSON.parse(localStorage.getItem(BOARD_STORAGE_KEY) ?? "null") as { seeded: boolean; items: { i: string }[] } | null;
const v3Defaults = () => JSON.stringify({ version: 3, items: packWidgets(DEFAULT_WIDGET_IDS, COLS.lg) });

async function openReset() {
  fireEvent.click(await screen.findByRole("button", { name: /Edit layout/i }));
  fireEvent.click(screen.getByRole("button", { name: /^Reset$/ }));
}

// Each test renders the whole board (react-grid-layout and up to 7 widgets); that render work, not a timer, is the
// cost. Alone a test takes 0.05 to 0.6 s, but with the whole suite in parallel on a loaded host it takes 2.5 to 5+ s,
// so these tests get 15 s.
const BOARD = { timeout: 15_000 };

describe("board start and reset (H27 AF2)", BOARD, () => {
  it("starts a fresh browser on an empty board", async () => {
    renderBoard();
    expect(await screen.findByText("Empty board")).toBeTruthy();
    expect(screen.queryByText(WIDGET_REGISTRY.kpis.title)).toBeNull();
  });

  it("keeps an existing v3 board's 7 default widgets", async () => {
    localStorage.setItem(LEGACY_BOARD_V3, v3Defaults());
    renderBoard();
    await waitFor(() => expect(screen.getAllByText(WIDGET_REGISTRY.kpis.title).length).toBeGreaterThan(0));
    for (const id of DEFAULT_WIDGET_IDS) expect(screen.getAllByText(WIDGET_REGISTRY[id].title).length).toBeGreaterThan(0);
  });

  it("offers two reset choices, Start empty and Use the starter set", async () => {
    renderBoard();
    await openReset();
    expect(screen.getByRole("button", { name: "Start empty" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use the starter set" })).toBeTruthy();
  });

  it("Use the starter set gives the DEFAULT_WIDGET_IDS board and saves it", async () => {
    renderBoard();
    await openReset();
    fireEvent.click(screen.getByRole("button", { name: "Use the starter set" }));
    for (const id of DEFAULT_WIDGET_IDS) expect(screen.getAllByText(WIDGET_REGISTRY[id].title).length).toBeGreaterThan(0);
    await waitFor(() => expect(stored()?.items.map((i) => i.i)).toEqual(DEFAULT_WIDGET_IDS));
    expect(stored()?.seeded).toBe(true);
  });

  it("Start empty clears the board, and the emptied board stays empty after a reload", async () => {
    localStorage.setItem(LEGACY_BOARD_V3, v3Defaults());
    renderBoard();
    await openReset();
    fireEvent.click(screen.getByRole("button", { name: "Start empty" }));
    expect(await screen.findByText("Empty board")).toBeTruthy();
    await waitFor(() => expect(stored()).toMatchObject({ seeded: false, items: [] }));
    cleanup();
    renderBoard();
    expect(await screen.findByText("Empty board")).toBeTruthy();
  });

  it("shows an empty board, not a crash, when storage is blocked", async () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("denied");
    });
    renderBoard();
    expect(await screen.findByText("Empty board")).toBeTruthy();
  });
});

// The layout is saved 300 ms after the last change. Leaving the board inside that window must not lose the change, and
// the save must not land later, after unmount, where it would overwrite the next board's own layout.
describe("the layout save on unmount", BOARD, () => {
  it("saves a pending change at once on unmount, and writes nothing afterwards", async () => {
    const view = renderBoard();
    await openReset();
    fireEvent.click(screen.getByRole("button", { name: "Use the starter set" }));
    view.unmount();
    expect(stored()?.items.map((i) => i.i)).toEqual(DEFAULT_WIDGET_IDS);
    localStorage.clear();
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(localStorage.getItem(BOARD_STORAGE_KEY)).toBeNull();
  });

  it("a stale save from the last board never overwrites the next board's layout", async () => {
    const first = renderBoard();
    await openReset();
    fireEvent.click(screen.getByRole("button", { name: "Use the starter set" }));
    first.unmount();
    localStorage.clear();
    localStorage.setItem(LEGACY_BOARD_V3, JSON.stringify({ version: 3, items: packWidgets(["kpis"], COLS.lg) }));
    renderBoard();
    await waitFor(() => expect(screen.getAllByText(WIDGET_REGISTRY.kpis.title).length).toBeGreaterThan(0));
    await new Promise((resolve) => setTimeout(resolve, 400));
    // The next board may save its own layout, but never the last board's.
    expect(stored()?.items.map((i) => i.i) ?? ["kpis"]).toEqual(["kpis"]);
  });
});
