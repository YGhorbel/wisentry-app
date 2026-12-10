import { describe, expect, it } from "vitest";
import { COLS, starterBoardState, type LayoutItem } from "@/lib/dashboard/board-layout";
import {
  BOARD_ACTIONS,
  applyBoardAction,
  blockedMessage,
  cancelledMessage,
  changeMessage,
  keyToBoardAction,
  positionLabel,
} from "@/lib/dashboard/board-keyboard";
import type { WidgetId } from "@/lib/dashboard/widget-registry";

// Keyboard move and resize on the board (issue #246 B7, section 2.4). Pure helpers: same collision and compaction as dragging.

const lg = () => starterBoardState().layouts!.lg!;
const md = () => starterBoardState().layouts!.md!;
const at = (layout: LayoutItem[], id: WidgetId) => layout.find((item) => item.i === id)!;
const overlaps = (a: LayoutItem, b: LayoutItem) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

function assertValid(layout: LayoutItem[], cols: number) {
  for (const item of layout) {
    expect(item.x).toBeGreaterThanOrEqual(0);
    expect(item.y).toBeGreaterThanOrEqual(0);
    expect(item.x + item.w).toBeLessThanOrEqual(cols);
    expect(item.w).toBeGreaterThanOrEqual(item.minW);
    expect(item.w).toBeLessThanOrEqual(item.maxW);
    expect(item.h).toBeGreaterThanOrEqual(item.minH);
    expect(item.h).toBeLessThanOrEqual(item.maxH);
  }
  for (let i = 0; i < layout.length; i++) {
    for (let j = i + 1; j < layout.length; j++) expect(overlaps(layout[i], layout[j]), `${layout[i].i} overlaps ${layout[j].i}`).toBe(false);
  }
}

describe("applyBoardAction: move", () => {
  it("moves up past the widget above, swapping places like a drag", () => {
    const next = applyBoardAction(lg(), "landscape", "up", COLS.lg)!;
    expect(at(next, "landscape")).toMatchObject({ x: 0, y: 0 });
    expect(at(next, "kpis")).toMatchObject({ x: 0, y: 5 });
    assertValid(next, COLS.lg);
  });

  it("moves down past the widget below", () => {
    const next = applyBoardAction(lg(), "kpis", "down", COLS.lg)!;
    expect(at(next, "kpis").y).toBeGreaterThan(0);
    expect(at(next, "landscape").y).toBe(0);
    assertValid(next, COLS.lg);
  });

  it("moves right and left one column", () => {
    const right = applyBoardAction(lg(), "seo", "right", COLS.lg)!;
    expect(at(right, "seo")).toMatchObject({ x: 5, y: 10 });
    const back = applyBoardAction(right, "seo", "left", COLS.lg)!;
    expect(at(back, "seo")).toMatchObject({ x: 4, y: 10 });
  });

  it("returns null at an edge, so nothing changes", () => {
    expect(applyBoardAction(lg(), "kpis", "up", COLS.lg)).toBeNull();
    expect(applyBoardAction(lg(), "kpis", "left", COLS.lg)).toBeNull();
    expect(applyBoardAction(lg(), "kpis", "right", COLS.lg)).toBeNull();
    expect(applyBoardAction(lg(), "cross", "down", COLS.lg)).toBeNull();
  });

  it("works on the narrow breakpoints too", () => {
    const next = applyBoardAction(md(), "seo", "up", COLS.md)!;
    expect(at(next, "seo").y).toBeLessThan(at(md(), "seo").y);
    assertValid(next, COLS.md);
  });
});

describe("applyBoardAction: resize", () => {
  it("wider grows one column and pushes a neighbour out of the way", () => {
    const next = applyBoardAction(lg(), "citations", "wider", COLS.lg)!;
    expect(at(next, "citations")).toMatchObject({ x: 0, y: 10, w: 5, h: 4 });
    assertValid(next, COLS.lg);
  });

  it("narrower, taller and shorter change one step each", () => {
    expect(at(applyBoardAction(lg(), "kpis", "narrower", COLS.lg)!, "kpis").w).toBe(11);
    expect(at(applyBoardAction(lg(), "kpis", "taller", COLS.lg)!, "kpis").h).toBe(6);
    expect(at(applyBoardAction(lg(), "kpis", "shorter", COLS.lg)!, "kpis").h).toBe(4);
  });

  it("stops at the widget's limits and at the grid edge", () => {
    expect(applyBoardAction(lg(), "kpis", "wider", COLS.lg)).toBeNull(); // full width
    const tall = applyBoardAction(lg(), "kpis", "taller", COLS.lg)!;
    expect(applyBoardAction(tall, "kpis", "taller", COLS.lg)).toBeNull(); // maxH 6
    const narrow = applyBoardAction(lg(), "citations", "narrower", COLS.lg)!;
    expect(at(narrow, "citations").w).toBe(3);
    expect(applyBoardAction(narrow, "citations", "narrower", COLS.lg)).toBeNull(); // minW 3
  });

  it("keeps the array order and the stored constraints", () => {
    const before = lg();
    const next = applyBoardAction(before, "citations", "wider", COLS.lg)!;
    expect(next.map((item) => item.i)).toEqual(before.map((item) => item.i));
    expect(at(next, "citations")).toMatchObject({ minW: 3, maxW: 6, minH: 3, maxH: 6 });
  });
});

describe("applyBoardAction: invariants", () => {
  it("never overlaps or leaves the grid, for every action on every widget", () => {
    for (const [layout, cols] of [[lg(), COLS.lg], [md(), COLS.md]] as const) {
      for (const item of layout) {
        for (const action of BOARD_ACTIONS) {
          const next = applyBoardAction(layout, item.i, action, cols);
          if (next) assertValid(next, cols);
        }
      }
    }
  });

  it("does not mutate its input and ignores an unknown widget", () => {
    const before = lg();
    const copy = JSON.parse(JSON.stringify(before));
    applyBoardAction(before, "landscape", "up", COLS.lg);
    applyBoardAction(before, "citations", "wider", COLS.lg);
    expect(before).toEqual(copy);
    expect(applyBoardAction(before, "nope" as WidgetId, "up", COLS.lg)).toBeNull();
  });
});

describe("keys and words", () => {
  it("maps arrows to moves and Shift+arrows to resizes", () => {
    expect(keyToBoardAction({ key: "ArrowUp", shiftKey: false })).toBe("up");
    expect(keyToBoardAction({ key: "ArrowDown", shiftKey: false })).toBe("down");
    expect(keyToBoardAction({ key: "ArrowLeft", shiftKey: false })).toBe("left");
    expect(keyToBoardAction({ key: "ArrowRight", shiftKey: false })).toBe("right");
    expect(keyToBoardAction({ key: "ArrowRight", shiftKey: true })).toBe("wider");
    expect(keyToBoardAction({ key: "ArrowLeft", shiftKey: true })).toBe("narrower");
    expect(keyToBoardAction({ key: "ArrowDown", shiftKey: true })).toBe("taller");
    expect(keyToBoardAction({ key: "ArrowUp", shiftKey: true })).toBe("shorter");
    expect(keyToBoardAction({ key: "Enter", shiftKey: false })).toBeNull();
  });

  it("announces positions from 1, sizes in columns and rows, and why nothing moved", () => {
    const item = { ...at(lg(), "seo") };
    expect(positionLabel(item)).toBe("row 11, column 5");
    expect(changeMessage("SEO performance", "down", item)).toBe("SEO performance moved to row 11, column 5");
    expect(changeMessage("SEO performance", "wider", item)).toBe("SEO performance resized to 6 columns wide, 4 rows tall");
    expect(blockedMessage("KPI cards", "up")).toBe("KPI cards cannot move up");
    expect(blockedMessage("KPI cards", "wider")).toBe("KPI cards cannot get wider");
    expect(cancelledMessage("SEO performance", item)).toBe("Changes cancelled. SEO performance is back at row 11, column 5");
  });
});
