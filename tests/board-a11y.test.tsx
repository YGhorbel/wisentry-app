import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { OverviewView } from "@/components/dashboard/overview-view";
import { DashboardShell } from "@/components/dashboard/shell";
import { BOARD_STORAGE_KEY, serializeBoard, starterBoardState } from "@/lib/dashboard/board-layout";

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

function renderBoard() {
  return render(
    <DashboardShell>
      <OverviewView />
    </DashboardShell>,
  );
}

// Each test renders the whole board (react-grid-layout and the 7 starter widgets); that render work, not a timer, is
// the cost. Alone a test takes 0.3 to 0.6 s, but with the whole suite in parallel on a loaded host it takes 2 to 5+ s,
// so these tests get 15 s.
const BOARD = { timeout: 15_000 };

describe("board accessibility", BOARD, () => {
  it("labels the loading box as a status named Loading board", () => {
    renderBoard();
    expect(screen.getByRole("status", { name: "Loading board" })).toBeTruthy();
  });

  it("uses Tailwind 4 outline classes, not ring-dashed, in edit mode", async () => {
    localStorage.setItem(BOARD_STORAGE_KEY, serializeBoard(starterBoardState()));
    const { container } = renderBoard();
    const edit = await screen.findByRole("button", { name: /Edit layout/i });
    fireEvent.click(edit);
    await waitFor(() => expect(container.innerHTML).toContain("outline-dashed"));
    expect(container.innerHTML).not.toContain("ring-dashed");
  });
});
