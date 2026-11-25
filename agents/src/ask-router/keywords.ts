import { SHOWABLE_WIDGET_IDS, type MirroredWidgetId } from "../registry/widgets-data";
import { ROUTER_KEYWORDS } from "./keywords-data";

/** A widget the chat can draw. */
export type ShowableId = MirroredWidgetId;
/** Every answer the router may give: a showable widget, or "none" (nothing fits). */
export type RouteId = ShowableId | "none";
const ROUTE_ID_LIST: RouteId[] = [...SHOWABLE_WIDGET_IDS, "none"];
export const ROUTE_IDS = ROUTE_ID_LIST as [RouteId, ...RouteId[]];

/** NFKC (full-width letters become ASCII), lowercase, every run of non-letters/digits to one space, padded (same as Next's `pad`). */
export function pad(text: string): string {
  return ` ${text.normalize("NFKC").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

const PADDED = ROUTER_KEYWORDS.map((r) => ({ widgetId: r.widgetId, keys: r.keywords.map((k) => pad(k).trimEnd()) }));

/** Stage 1: the first showable widget whose keyword starts a word in the ask, else null. No model, nothing logged. */
export function matchKeywords(text: string): ShowableId | null {
  const q = pad(text);
  if (q.trim() === "") return null;
  for (const { widgetId, keys } of PADDED) if (keys.some((k) => q.includes(k))) return widgetId;
  return null;
}
