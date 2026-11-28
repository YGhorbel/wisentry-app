import { describe, expect, it } from "vitest";
import {
  BOARD_STORAGE_KEY,
  COLS,
  LEGACY_BOARD_V3,
  LEGACY_LAYOUT_V1,
  LEGACY_LAYOUT_V2,
  LEGACY_ORDER_KEY,
  emptyBoardState,
  migrateFromLegacyStorage,
  packWidgets,
  parseStoredBoard,
  serializeBoard,
  starterBoardState,
} from "@/lib/dashboard/board-layout";
import { DEFAULT_WIDGET_IDS } from "@/lib/dashboard/widget-registry";

function reader(entries: Record<string, string>) {
  return (key: string) => entries[key] ?? null;
}
const ids = (board: { items: { i: string }[] }) => board.items.map((item) => item.i);

describe("board v4 storage (H27 AF2)", () => {
  it("uses the v4 key and keeps the v3 key only for migration", () => {
    expect(BOARD_STORAGE_KEY).toBe("wisentry.dash.myBoard.v4");
    expect(LEGACY_BOARD_V3).toBe("wisentry.dash.myBoard.v3");
  });

  it("starts a fresh browser on an empty, unseeded board", () => {
    const board = migrateFromLegacyStorage(reader({}));
    expect(board.version).toBe(4);
    expect(board.seeded).toBe(false);
    expect(board.items).toEqual([]);
    for (const bp of Object.keys(COLS) as (keyof typeof COLS)[]) expect(board.layouts?.[bp]).toEqual([]);
  });

  it("keeps an emptied v4 board empty after a reload", () => {
    const stored = serializeBoard({ ...emptyBoardState() });
    const board = migrateFromLegacyStorage(reader({ [BOARD_STORAGE_KEY]: stored }));
    expect(board.items).toEqual([]);
    expect(JSON.parse(stored)).toMatchObject({ version: 4, seeded: false, items: [] });
  });

  it("round-trips a v4 board with widgets", () => {
    const items = packWidgets(["fanout", "share"], COLS.lg);
    const stored = serializeBoard({ ...emptyBoardState(), items, layouts: { lg: items } });
    expect(ids(parseStoredBoard(stored))).toEqual(["fanout", "share"]);
  });

  it("gives an empty board for a legacy list with no known id", () => {
    for (const key of [LEGACY_ORDER_KEY, LEGACY_LAYOUT_V2]) {
      const board = migrateFromLegacyStorage(reader({ [key]: JSON.stringify(["gone", "also-gone"]) }));
      expect(board.items).toEqual([]);
      expect(board.seeded).toBe(false);
    }
  });

  it("keeps the known ids of a legacy list", () => {
    const board = migrateFromLegacyStorage(reader({ [LEGACY_ORDER_KEY]: JSON.stringify(["gone", "share"]) }));
    expect(ids(board)).toEqual(["share"]);
  });

  it("gives an empty board for a legacy v1 map that hid every widget", () => {
    const hidden = Object.fromEntries(DEFAULT_WIDGET_IDS.map((id) => [id, false]));
    expect(migrateFromLegacyStorage(reader({ [LEGACY_LAYOUT_V1]: JSON.stringify(hidden) })).items).toEqual([]);
  });

  it("keeps the 7 default widgets of an existing v3 board on migration", () => {
    const v3 = JSON.stringify({ version: 3, items: packWidgets(DEFAULT_WIDGET_IDS, COLS.lg) });
    const board = migrateFromLegacyStorage(reader({ [LEGACY_BOARD_V3]: v3 }));
    expect(board.version).toBe(4);
    expect(ids(board)).toEqual(DEFAULT_WIDGET_IDS);
    expect(DEFAULT_WIDGET_IDS).toHaveLength(7);
    for (const bp of Object.keys(COLS) as (keyof typeof COLS)[]) expect(board.layouts?.[bp]).toHaveLength(7);
  });

  it("prefers the v4 board over an older v3 board", () => {
    const v3 = JSON.stringify({ version: 3, items: packWidgets(DEFAULT_WIDGET_IDS, COLS.lg) });
    const board = migrateFromLegacyStorage(reader({ [LEGACY_BOARD_V3]: v3, [BOARD_STORAGE_KEY]: serializeBoard(emptyBoardState()) }));
    expect(board.items).toEqual([]);
  });

  it("gives an empty board for corrupt or unknown stored data", () => {
    for (const raw of ["{not json", "null", "[]", JSON.stringify({ version: 9, items: [] }), JSON.stringify({ version: 4, items: "x" })]) {
      expect(parseStoredBoard(raw).items).toEqual([]);
    }
  });

  it("drops unknown or malformed items and keeps the rest", () => {
    const good = packWidgets(["share"], COLS.lg)[0]!;
    const raw = JSON.stringify({ version: 4, seeded: false, items: [good, { i: "gone", x: 0, y: 0, w: 1, h: 1 }, { i: "kpis" }] });
    expect(ids(parseStoredBoard(raw))).toEqual(["share"]);
  });

  it("builds the starter set from DEFAULT_WIDGET_IDS and the empty board with nothing", () => {
    const starter = starterBoardState();
    expect(ids(starter)).toEqual(DEFAULT_WIDGET_IDS);
    expect(starter.seeded).toBe(true);
    const empty = emptyBoardState();
    expect(empty).toMatchObject({ version: 4, seeded: false, items: [] });
  });
});
