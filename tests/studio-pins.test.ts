import { describe, expect, it } from "vitest";
import { BOARD_STORAGE_KEY, COLS, LEGACY_BOARD_V3, layoutHas, packWidgets, parseStoredBoard } from "@/lib/dashboard/board-layout";
import { DEFAULT_WIDGET_IDS } from "@/lib/dashboard/widget-registry";
import { PIN_STORAGE_KEY, listPins, pinToBoard, unpinFromBoard, type PinStorage } from "@/lib/studio/pins";
import { SAMPLE_PLAYGROUND, type PanelItem } from "@/lib/studio";

function memory(): PinStorage & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
}
const item: PanelItem = { ...SAMPLE_PLAYGROUND.panelItems[0]!, widgetId: "fanout" };

describe("pinToBoard", () => {
  it("adds the widget to the dashboard board layout at every breakpoint and records the pin", () => {
    const s = memory();
    expect(pinToBoard(item, s)).toEqual({ status: "pinned" });
    const board = parseStoredBoard(s.data.get(BOARD_STORAGE_KEY) ?? null);
    expect(layoutHas(board.items, "fanout")).toBe(true);
    for (const bp of ["lg", "md", "sm", "xs"] as const) expect(layoutHas(board.layouts?.[bp] ?? [], "fanout")).toBe(true);
    expect(listPins(s).map((p) => p.panelItemId)).toEqual([item.id]);
  });

  it("does not pin twice", () => {
    const s = memory();
    pinToBoard(item, s);
    expect(pinToBoard(item, s)).toEqual({ status: "already" });
    expect(listPins(s)).toHaveLength(1);
  });

  it("pins share on fresh storage, since a fresh board is empty (H27 AF2)", () => {
    const s = memory();
    expect(pinToBoard({ ...item, widgetId: "share" }, s)).toEqual({ status: "pinned" });
    expect(parseStoredBoard(s.data.get(BOARD_STORAGE_KEY) ?? null).items.map((i) => i.i)).toEqual(["share"]);
  });

  it("reports already when the widget is on a stored board", () => {
    const s = memory();
    s.data.set(LEGACY_BOARD_V3, JSON.stringify({ version: 3, items: packWidgets(DEFAULT_WIDGET_IDS, COLS.lg) }));
    expect(pinToBoard({ ...item, widgetId: "share" }, s).status).toBe("already");
  });

  it("returns an error and never throws when storage fails", () => {
    const bad: PinStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(pinToBoard(item, bad)).toEqual({ status: "error" });
    expect(listPins(bad)).toEqual([]);
  });

  it("ignores corrupt stored pins", () => {
    const s = memory();
    s.data.set(PIN_STORAGE_KEY, "{not json");
    expect(listPins(s)).toEqual([]);
  });

  it("stores no payload data in the pin record", () => {
    const s = memory();
    pinToBoard(item, s);
    expect(Object.keys(listPins(s)[0]!).sort()).toEqual(["panelItemId", "pinnedAt", "title", "widgetId"]);
  });
});

describe("unpinFromBoard (H27 AF5 Undo)", () => {
  const stored = (s: ReturnType<typeof memory>) => parseStoredBoard(s.data.get(BOARD_STORAGE_KEY) ?? null);

  it("removes the board item at every breakpoint and the pin record", () => {
    const s = memory();
    pinToBoard(item, s);
    expect(unpinFromBoard(item.id, s)).toEqual({ status: "removed" });
    const board = stored(s);
    expect(layoutHas(board.items, "fanout")).toBe(false);
    for (const bp of ["lg", "md", "sm", "xs"] as const) expect(layoutHas(board.layouts?.[bp] ?? [], "fanout")).toBe(false);
    expect(listPins(s)).toEqual([]);
  });

  it("keeps the other widgets and pins", () => {
    const s = memory();
    const other: PanelItem = { ...item, id: "pnl_other000000000001", widgetId: "share" };
    pinToBoard(item, s);
    pinToBoard(other, s);
    unpinFromBoard(item.id, s);
    expect(stored(s).items.map((i) => i.i)).toEqual(["share"]);
    expect(listPins(s).map((p) => p.panelItemId)).toEqual([other.id]);
  });

  it("lets the same result be pinned again after Undo", () => {
    const s = memory();
    pinToBoard(item, s);
    unpinFromBoard(item.id, s);
    expect(pinToBoard(item, s)).toEqual({ status: "pinned" });
  });

  it("changes nothing for a result that was never pinned", () => {
    const s = memory();
    s.data.set(LEGACY_BOARD_V3, JSON.stringify({ version: 3, items: packWidgets(["fanout"], COLS.lg) }));
    expect(unpinFromBoard(item.id, s)).toEqual({ status: "missing" });
    expect(s.data.has(BOARD_STORAGE_KEY)).toBe(false);
  });

  it("returns an error and never throws when storage fails", () => {
    const s = memory();
    pinToBoard(item, s);
    const full: PinStorage = {
      getItem: (k) => s.getItem(k),
      setItem: () => {
        throw new Error("full");
      },
    };
    expect(unpinFromBoard(item.id, full)).toEqual({ status: "error" });
    const denied: PinStorage = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {},
    };
    expect(unpinFromBoard(item.id, denied)).toEqual({ status: "error" });
  });
});
