import { cloneLayout, moveElement, verticalCompactor, type LayoutItem as RglLayoutItem } from "react-grid-layout/core";
import { clampItem, type LayoutItem } from "./board-layout";
import type { WidgetId } from "./widget-registry";

/**
 * Keyboard move and resize for the board (issue #246 B7, section 2.4). Each action is one grid step, resolved with
 * react-grid-layout's own collision and vertical compaction, so a keyboard move lands where the same drag would.
 */

export const MOVE_ACTIONS = ["up", "down", "left", "right"] as const;
export const SIZE_ACTIONS = ["wider", "narrower", "taller", "shorter"] as const;
export const BOARD_ACTIONS = [...MOVE_ACTIONS, ...SIZE_ACTIONS] as const;
export type MoveAction = (typeof MOVE_ACTIONS)[number];
export type SizeAction = (typeof SIZE_ACTIONS)[number];
export type BoardAction = (typeof BOARD_ACTIONS)[number];

export const BOARD_ACTION_LABELS: Record<BoardAction, string> = {
  up: "Move up",
  down: "Move down",
  left: "Move left",
  right: "Move right",
  wider: "Wider",
  narrower: "Narrower",
  taller: "Taller",
  shorter: "Shorter",
};

export const isMoveAction = (action: BoardAction): action is MoveAction => (MOVE_ACTIONS as readonly string[]).includes(action);
const isMove = isMoveAction;

/** Arrows move, Shift+arrows resize (right/down grow, left/up shrink). Anything else is not a board key. */
export function keyToBoardAction(e: { key: string; shiftKey: boolean }): BoardAction | null {
  switch (e.key) {
    case "ArrowUp":
      return e.shiftKey ? "shorter" : "up";
    case "ArrowDown":
      return e.shiftKey ? "taller" : "down";
    case "ArrowLeft":
      return e.shiftKey ? "narrower" : "left";
    case "ArrowRight":
      return e.shiftKey ? "wider" : "right";
    default:
      return null;
  }
}

function toRgl(layout: LayoutItem[]): RglLayoutItem[] {
  return cloneLayout(layout.map(({ i, x, y, w, h, minW, minH, maxW, maxH }) => ({ i, x, y, w, h, minW, minH, maxW, maxH })));
}

/** Back to board items, in the input's order, with the input's constraints (clamped for `cols`). */
function fromRgl(before: LayoutItem[], rgl: readonly RglLayoutItem[], cols: number): LayoutItem[] {
  const byId = new Map(rgl.map((item) => [item.i, item]));
  return before.map((item) => {
    const r = byId.get(item.i);
    return clampItem({ ...item, x: r?.x ?? item.x, y: r?.y ?? item.y, w: r?.w ?? item.w, h: r?.h ?? item.h }, cols);
  });
}

const samePlace = (a: LayoutItem[], b: LayoutItem[]) =>
  a.every((item, k) => item.x === b[k].x && item.y === b[k].y && item.w === b[k].w && item.h === b[k].h);

function tryMove(layout: LayoutItem[], id: WidgetId, x: number, y: number, cols: number): LayoutItem[] {
  const rgl = toRgl(layout);
  const l = rgl.find((item) => item.i === id)!;
  const moved = moveElement(rgl, l, x, y, true, false, "vertical", cols, false);
  return fromRgl(layout, verticalCompactor.compact(moved, cols), cols);
}

function move(layout: LayoutItem[], item: LayoutItem, action: MoveAction, cols: number): LayoutItem[] | null {
  if (action === "left" || action === "right") {
    const x = item.x + (action === "left" ? -1 : 1);
    if (x < 0 || x + item.w > cols) return null;
    return tryMove(layout, item.i, x, item.y, cols);
  }
  // Compaction pulls an item back up into any gap, so a vertical step goes as far as it takes to change place
  // (past the neighbour above or below), the same as dragging there.
  const bottom = layout.reduce((max, other) => Math.max(max, other.y + other.h), 0);
  const before = layout.find((other) => other.i === item.i)!;
  for (let step = 1; step <= bottom + 1; step++) {
    const y = item.y + (action === "up" ? -step : step);
    if (y < 0) return null;
    const next = tryMove(layout, item.i, item.x, y, cols);
    const after = next.find((other) => other.i === item.i)!;
    if (action === "up" ? after.y < before.y : after.y > before.y) return next;
  }
  return null;
}

function resize(layout: LayoutItem[], item: LayoutItem, action: SizeAction, cols: number): LayoutItem[] | null {
  const w = item.w + (action === "wider" ? 1 : action === "narrower" ? -1 : 0);
  const h = item.h + (action === "taller" ? 1 : action === "shorter" ? -1 : 0);
  if (w < item.minW || w > item.maxW || item.x + w > cols || h < item.minH || h > item.maxH) return null;
  const rgl = toRgl(layout);
  const l = rgl.find((other) => other.i === item.i)!;
  l.w = w;
  l.h = h;
  // The resized item keeps its place; the compactor moves whatever it now overlaps below it.
  const compacted = verticalCompactor.compact([l, ...rgl.filter((other) => other !== l)], cols);
  return fromRgl(layout, compacted, cols);
}

/** One step of `action` for widget `id`, as a new layout, or null when it cannot happen (edge or size limit). */
export function applyBoardAction(layout: LayoutItem[], id: WidgetId, action: BoardAction, cols: number): LayoutItem[] | null {
  const item = layout.find((other) => other.i === id);
  if (!item) return null;
  const next = isMove(action) ? move(layout, item, action, cols) : resize(layout, item, action, cols);
  return next && !samePlace(layout, next) ? next : null;
}

export const positionLabel = (item: Pick<LayoutItem, "x" | "y">) => `row ${item.y + 1}, column ${item.x + 1}`;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export function changeMessage(title: string, action: BoardAction, item: LayoutItem): string {
  if (isMove(action)) return `${title} moved to ${positionLabel(item)}`;
  return `${title} resized to ${plural(item.w, "column")} wide, ${plural(item.h, "row")} tall`;
}

export function blockedMessage(title: string, action: BoardAction): string {
  return isMove(action) ? `${title} cannot move ${action}` : `${title} cannot get ${action}`;
}

export const cancelledMessage = (title: string, item: LayoutItem) => `Changes cancelled. ${title} is back at ${positionLabel(item)}`;
