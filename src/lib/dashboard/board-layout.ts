import { z } from "zod";
import {
  DEFAULT_WIDGET_IDS,
  WIDGET_REGISTRY,
  getWidget,
  isWidgetId,
  type WidgetId,
} from "./widget-registry";

export const BOARD_STORAGE_KEY = "wisentry.dash.myBoard.v4";
/** Read once to migrate an existing board; never written. */
export const LEGACY_BOARD_V3 = "wisentry.dash.myBoard.v3";
export const LEGACY_ORDER_KEY = "wisentry.dash.myBoard.v1";
export const LEGACY_SIZES_KEY = "wisentry.dash.myBoard.sizes.v1";
export const LEGACY_SIZES_KEY_V2 = "wisentry.dash.myBoard.sizes.v2";
export const LEGACY_LAYOUT_V2 = "wisentry.dash.overviewLayout.v2";
export const LEGACY_LAYOUT_V1 = "wisentry.dash.overviewLayout.v1";

export const BREAKPOINTS = { lg: 1200, md: 768, sm: 480, xs: 0 } as const;
export const COLS = { lg: 12, md: 8, sm: 4, xs: 2 } as const;
export type Breakpoint = keyof typeof COLS;

export type LayoutItem = {
  i: WidgetId;
  x: number;
  y: number;
  w: number;
  h: number;
  minW: number;
  minH: number;
  maxW: number;
  maxH: number;
};

/**
 * Stored board (H27 AF2). `seeded` is true only when the widgets came from the starter set (Reset's "Use the starter set",
 * or an existing v3 board, which the old code seeded); a fresh or emptied board is `seeded: false` and stays empty.
 */
export type BoardLayoutV4 = {
  version: 4;
  seeded: boolean;
  items: LayoutItem[];
  layouts?: Partial<Record<Breakpoint, LayoutItem[]>>;
  configs?: Partial<Record<WidgetId, Record<string, unknown>>>;
};

export function constraintsFor(id: WidgetId, cols: number): Pick<LayoutItem, "minW" | "minH" | "maxW" | "maxH"> {
  const def = getWidget(id);
  return {
    minW: Math.min(def.minSize.w, cols),
    minH: def.minSize.h,
    maxW: Math.min(def.maxSize.w, cols),
    maxH: def.maxSize.h,
  };
}

export function clampItem(item: LayoutItem, cols: number): LayoutItem {
  const c = constraintsFor(item.i, cols);
  const w = Math.min(Math.max(item.w, c.minW), c.maxW, cols);
  const h = Math.min(Math.max(item.h, c.minH), c.maxH);
  const x = Math.min(Math.max(0, item.x), Math.max(0, cols - w));
  return { ...item, ...c, w, h, x, y: Math.max(0, item.y) };
}

export function withConstraints(items: LayoutItem[], cols: number): LayoutItem[] {
  return items.filter((item) => isWidgetId(item.i)).map((item) => clampItem(item, cols));
}

export function stripUnknownWidgets(items: LayoutItem[]): LayoutItem[] {
  return items.filter((item) => isWidgetId(item.i));
}

/** Pack widgets top-to-bottom using default sizes. */
export function packWidgets(ids: WidgetId[], cols: number): LayoutItem[] {
  const items: LayoutItem[] = [];
  let x = 0;
  let y = 0;
  let rowH = 0;

  for (const id of ids) {
    if (!isWidgetId(id)) continue;
    const def = WIDGET_REGISTRY[id];
    const c = constraintsFor(id, cols);
    const w = Math.min(def.defaultSize.w, c.maxW, cols);
    const h = Math.min(Math.max(def.defaultSize.h, c.minH), c.maxH);

    if (x + w > cols) {
      x = 0;
      y += rowH;
      rowH = 0;
    }

    items.push({ i: id, x, y, w, h, ...c });
    x += w;
    rowH = Math.max(rowH, h);
  }

  return items;
}

export function defaultLayoutFor(cols: number = COLS.lg): LayoutItem[] {
  return packWidgets(DEFAULT_WIDGET_IDS, cols);
}

/** The board a fresh browser starts with, and Reset's "Start empty": no widgets at any breakpoint. */
export function emptyBoardState(): BoardLayoutV4 {
  return { version: 4, seeded: false, items: [], layouts: { lg: [], md: [], sm: [], xs: [] } };
}

/** Reset's "Use the starter set": the `DEFAULT_WIDGET_IDS` widgets, packed at every breakpoint. */
export function starterBoardState(): BoardLayoutV4 {
  return boardFromIds(DEFAULT_WIDGET_IDS, true);
}

export function findOpenSlot(layout: LayoutItem[], id: WidgetId, cols: number): LayoutItem {
  const def = getWidget(id);
  const c = constraintsFor(id, cols);
  const w = Math.min(def.defaultSize.w, c.maxW, cols);
  const h = Math.min(Math.max(def.defaultSize.h, c.minH), c.maxH);

  const occupied = (x: number, y: number) =>
    layout.some(
      (item) => x < item.x + item.w && x + w > item.x && y < item.y + item.h && y + h > item.y,
    );

  const maxY = layout.reduce((m, item) => Math.max(m, item.y + item.h), 0);
  for (let y = 0; y <= maxY + 1; y++) {
    for (let x = 0; x <= cols - w; x++) {
      if (!occupied(x, y)) {
        return { i: id, x, y, w, h, ...c };
      }
    }
  }

  return { i: id, x: 0, y: maxY, w, h, ...c };
}

export function layoutHas(layout: LayoutItem[], id: WidgetId): boolean {
  return layout.some((item) => item.i === id);
}

export function removeFromLayout(layout: LayoutItem[], id: WidgetId): LayoutItem[] {
  return layout.filter((item) => item.i !== id);
}

/** Pack the same ids at every breakpoint; `lg` is also the canonical `items`. */
function boardFromIds(ids: WidgetId[], seeded: boolean): BoardLayoutV4 {
  const unique = [...new Set(ids.filter(isWidgetId))];
  const layouts: NonNullable<BoardLayoutV4["layouts"]> = {};
  for (const bp of Object.keys(COLS) as Breakpoint[]) layouts[bp] = packWidgets(unique, COLS[bp]);
  return { version: 4, seeded, items: layouts.lg ?? [], layouts };
}

const StoredItemSchema = z.looseObject({
  i: z.string(),
  x: z.number(),
  y: z.number(),
  w: z.number(),
  h: z.number(),
});

const StoredBoardSchema = z.looseObject({
  version: z.union([z.literal(3), z.literal(4)]),
  seeded: z.boolean().optional(),
  items: z.array(z.unknown()),
  layouts: z.record(z.string(), z.array(z.unknown())).optional(),
  configs: z.record(z.string(), z.record(z.string(), z.unknown())).optional(),
});

/** Keep the well-formed items with a known widget id, clamped to the grid. Malformed entries are dropped one by one. */
function cleanItems(raw: unknown[], cols: number): LayoutItem[] {
  const items: LayoutItem[] = [];
  for (const entry of raw) {
    const parsed = StoredItemSchema.safeParse(entry);
    if (!parsed.success || !isWidgetId(parsed.data.i)) continue;
    const { i, x, y, w, h } = parsed.data;
    items.push(clampItem({ i, x, y, w, h, ...constraintsFor(i, cols) }, cols));
  }
  return items;
}

/**
 * Parse a stored v4 board (or a v3 board during migration). Anything missing, corrupt or of another version gives an empty
 * board: the app never seeds widgets on its own (H27 AF2). A v3 board keeps its widgets; an emptied board stays empty.
 */
export function parseStoredBoard(raw: string | null): BoardLayoutV4 {
  if (!raw) return emptyBoardState();
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return emptyBoardState();
  }
  const parsed = StoredBoardSchema.safeParse(json);
  if (!parsed.success) return emptyBoardState();
  const stored = parsed.data;
  const items = cleanItems(stored.items, COLS.lg);
  const layouts: NonNullable<BoardLayoutV4["layouts"]> = {};
  for (const bp of Object.keys(COLS) as Breakpoint[]) {
    const src = stored.layouts?.[bp];
    layouts[bp] = src ? cleanItems(src, COLS[bp]) : packWidgets(items.map((item) => item.i), COLS[bp]);
  }
  const seeded = stored.version === 3 ? items.length > 0 : (stored.seeded ?? false);
  const configs = stored.configs as BoardLayoutV4["configs"];
  return { version: 4, seeded, items, layouts, ...(configs ? { configs } : {}) };
}

/**
 * Read the board, newest key first: v4, then v3, then the older id lists and the v1 show/hide map. A legacy source with no
 * known widget gives an empty board. `read` errors are not caught here, so a caller can tell blocked storage from an empty
 * one: wrap the call in try/catch.
 */
export function migrateFromLegacyStorage(read: (key: string) => string | null): BoardLayoutV4 {
  const v4 = read(BOARD_STORAGE_KEY);
  if (v4) return parseStoredBoard(v4);

  const v3 = read(LEGACY_BOARD_V3);
  if (v3) return parseStoredBoard(v3);

  for (const key of [LEGACY_ORDER_KEY, LEGACY_LAYOUT_V2]) {
    const raw = read(key);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) return boardFromIds(parsed.filter(isWidgetId), false);
    } catch {
      // continue
    }
  }

  const legacyBool = read(LEGACY_LAYOUT_V1);
  if (legacyBool) {
    try {
      const parsed = JSON.parse(legacyBool) as Partial<Record<string, boolean>> | null;
      if (parsed && typeof parsed === "object") {
        const ids = DEFAULT_WIDGET_IDS.filter((id) => parsed[id] !== false);
        return boardFromIds(ids, ids.length > 0);
      }
    } catch {
      // ignore
    }
  }

  return emptyBoardState();
}

export function serializeBoard(state: BoardLayoutV4): string {
  return JSON.stringify(state);
}

export function limitEdge(w: number, h: number, id: WidgetId, cols: number): "min" | "max" | null {
  const c = constraintsFor(id, cols);
  const atMin = w <= c.minW || h <= c.minH;
  const atMax = w >= c.maxW || h >= c.maxH;
  if (atMin && !atMax) return "min";
  if (atMax && !atMin) return "max";
  if (atMin && atMax) return "min";
  return null;
}
