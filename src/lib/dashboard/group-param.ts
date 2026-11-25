import { z } from "zod";
import { WIDGET_GROUPS, type WidgetGroupId } from "@/lib/dashboard/widget-registry";

const GroupIdSchema = z.enum(WIDGET_GROUPS.map((g) => g.id) as [WidgetGroupId, ...WidgetGroupId[]]);

/** Reads `/dashboard?group=`: a known group id, or null for anything else (empty, unknown, stale, wrong case). */
export function parseGroupParam(raw: string): WidgetGroupId | null {
  const parsed = GroupIdSchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}
