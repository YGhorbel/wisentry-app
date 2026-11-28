import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PinControl } from "@/components/studio/PinControl";
import { BOARD_STORAGE_KEY, layoutHas, parseStoredBoard } from "@/lib/dashboard/board-layout";
import { SAMPLE_PLAYGROUND, type PanelItem } from "@/lib/studio";
import { PIN_STORAGE_KEY, listPins } from "@/lib/studio/pins";

vi.mock("next/navigation", () => ({
  usePathname: () => "/studio",
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const item: PanelItem = { ...SAMPLE_PLAYGROUND.panelItems[0]!, widgetId: "fanout" };
const board = () => parseStoredBoard(localStorage.getItem(BOARD_STORAGE_KEY));

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function pin() {
  render(<PinControl item={item} />);
  fireEvent.click(screen.getByRole("button", { name: "Pin to board" }));
  return screen.getByRole("status");
}

describe("pin confirmation with Open board and Undo (H27 AF5)", () => {
  it("shows a status line with an Open board link and an Undo button after a pin", () => {
    const status = pin();
    expect(status.textContent).toContain("Pinned to your board");
    expect(within(status).getByRole("link", { name: "Open board" }).getAttribute("href")).toBe("/dashboard");
    expect(within(status).getByRole("button", { name: "Undo" })).toBeTruthy();
  });

  it("Undo removes the board item and the pin record, and the result can be pinned again", () => {
    const status = pin();
    expect(layoutHas(board().items, "fanout")).toBe(true);
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    expect(layoutHas(board().items, "fanout")).toBe(false);
    expect(listPins(localStorage)).toEqual([]);
    expect(screen.getByRole("status").textContent).toContain("Pin removed");
    expect((screen.getByRole("button", { name: "Pin to board" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("shows an error and keeps the pin when Undo cannot save", () => {
    const status = pin();
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    fireEvent.click(within(status).getByRole("button", { name: "Undo" }));
    expect(screen.getByRole("alert").textContent).toContain("Could not undo");
    vi.restoreAllMocks();
    expect(localStorage.getItem(PIN_STORAGE_KEY)).toContain(item.id);
  });

  it("offers Open board but no Undo when the widget was already on the board", () => {
    localStorage.setItem(BOARD_STORAGE_KEY, JSON.stringify({ version: 4, seeded: false, items: [{ i: "fanout", x: 0, y: 0, w: 6, h: 6 }] }));
    const status = pin();
    expect(status.textContent).toContain("Already on your board");
    expect(within(status).getByRole("link", { name: "Open board" })).toBeTruthy();
    expect(within(status).queryByRole("button", { name: "Undo" })).toBeNull();
  });
});
