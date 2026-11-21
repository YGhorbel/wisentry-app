import { describe, expect, it } from "vitest";
import { BOARD_STORAGE_KEY, layoutHas, parseStoredBoard } from "@/lib/dashboard/board-layout";
import { PIN_STORAGE_KEY, listPins, pinToBoard, type PinStorage } from "@/lib/studio/pins";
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

  it("reports already when the widget is on the default board", () => {
    const s = memory();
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
