/**
 * UI8: "Pin to board" from the Studio playground. No gateway route saves board pins yet, so a pin is client-side only: it adds the
 * widget to the existing dashboard board layout (the same localStorage board `overview-view.tsx` reads) and keeps a small record.
 * Every storage call is wrapped in try/catch; a failure returns `{ status: "error" }` and never throws.
 */
import { z } from "zod";
import {
  BOARD_STORAGE_KEY,
  COLS,
  findOpenSlot,
  layoutHas,
  migrateFromLegacyStorage,
  serializeBoard,
  type Breakpoint,
} from "@/lib/dashboard/board-layout";
import type { PanelItem } from "./types";

export const PIN_STORAGE_KEY = "wisentry.studio.pins.v1";

/** Shape of `window.localStorage` that this module needs, so tests pass a fake. */
export type PinStorage = Pick<Storage, "getItem" | "setItem">;

/** The record kept per pin. It holds no result data, only what is needed to list it. */
export const PinRecordSchema = z.strictObject({
  panelItemId: z.string().min(1),
  widgetId: z.string().min(1),
  title: z.string().min(1),
  pinnedAt: z.iso.datetime(),
});
export type PinRecord = z.infer<typeof PinRecordSchema>;

export type PinResult = { status: "pinned" } | { status: "already" } | { status: "error" };

export function listPins(storage: PinStorage): PinRecord[] {
  try {
    const parsed = z.array(PinRecordSchema).safeParse(JSON.parse(storage.getItem(PIN_STORAGE_KEY) ?? "[]"));
    return parsed.success ? parsed.data : [];
  } catch {
    return [];
  }
}

export function pinToBoard(item: PanelItem, storage: PinStorage): PinResult {
  try {
    const board = migrateFromLegacyStorage((key) => storage.getItem(key));
    const pins = listPins(storage);
    if (layoutHas(board.items, item.widgetId) || pins.some((p) => p.panelItemId === item.id)) return { status: "already" };
    const layouts: NonNullable<typeof board.layouts> = {};
    for (const bp of Object.keys(COLS) as Breakpoint[]) {
      const current = board.layouts?.[bp] ?? [];
      layouts[bp] = [...current, findOpenSlot(current, item.widgetId, COLS[bp])];
    }
    const next = { ...board, items: [...board.items, findOpenSlot(board.items, item.widgetId, COLS.lg)], layouts };
    const record: PinRecord = { panelItemId: item.id, widgetId: item.widgetId, title: item.title, pinnedAt: new Date().toISOString() };
    storage.setItem(BOARD_STORAGE_KEY, serializeBoard(next));
    storage.setItem(PIN_STORAGE_KEY, JSON.stringify([...pins, record]));
    return { status: "pinned" };
  } catch {
    return { status: "error" };
  }
}

export type UnpinResult = { status: "removed" } | { status: "missing" } | { status: "error" };

/**
 * H27 AF5 Undo: removes the widget a pin added and the pin record. A result with no pin record changes nothing,
 * so Undo never removes a widget the founder placed by hand. Pins stay in the one local key.
 */
export function unpinFromBoard(panelItemId: string, storage: PinStorage): UnpinResult {
  try {
    const parsed = z.array(PinRecordSchema).safeParse(JSON.parse(storage.getItem(PIN_STORAGE_KEY) ?? "[]"));
    const pins = parsed.success ? parsed.data : [];
    const record = pins.find((p) => p.panelItemId === panelItemId);
    if (!record) return { status: "missing" };
    const before = storage.getItem(BOARD_STORAGE_KEY);
    const board = migrateFromLegacyStorage((key) => storage.getItem(key));
    const layouts: NonNullable<typeof board.layouts> = {};
    for (const bp of Object.keys(COLS) as Breakpoint[]) {
      layouts[bp] = (board.layouts?.[bp] ?? []).filter((l) => l.i !== record.widgetId);
    }
    const next = { ...board, items: board.items.filter((l) => l.i !== record.widgetId), layouts };
    storage.setItem(BOARD_STORAGE_KEY, serializeBoard(next));
    try {
      storage.setItem(PIN_STORAGE_KEY, JSON.stringify(pins.filter((p) => p.panelItemId !== panelItemId)));
    } catch (err) {
      if (before !== null) storage.setItem(BOARD_STORAGE_KEY, before);
      throw err;
    }
    return { status: "removed" };
  } catch {
    return { status: "error" };
  }
}
