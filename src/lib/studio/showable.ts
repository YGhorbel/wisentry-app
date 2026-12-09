/**
 * The widgets the Studio can both fill and draw (H26, #158 D8.1): `VISUALISE_WIDGETS` intersected with the panel's renderers. Founder,
 * 2026-11-18: share, visibility and sentiment; #177 item 3 adds competitor changes (a list, not a chart). Every other widget opens in the dashboard. At most 15 ids (D8.3); past 15, the v1 tool
 * input becomes a union on `group`. `agents/src/registry/widgets-data.ts` mirrors this set; the mirror test fails on drift.
 */
import type { VisualiseWidget } from "./visualise";

export const STUDIO_SHOWABLE = ["share", "visibility", "sentiment", "competitor-changes"] as const satisfies readonly VisualiseWidget[];
export type StudioShowable = (typeof STUDIO_SHOWABLE)[number];

export function isShowable(value: unknown): value is StudioShowable {
  return typeof value === "string" && (STUDIO_SHOWABLE as readonly string[]).includes(value);
}
