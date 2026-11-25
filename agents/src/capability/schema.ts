import { z } from "zod";
import { ProjectId } from "../harness/store";
import { WIDGET_GROUP_IDS, WIDGETS_DATA, type MirroredWidgetId } from "../registry/widgets-data";

/**
 * Founder chat step 3: the capability-miss counter (app.capability_misses, 0049). A miss is a group, the closest widget id and a reason:
 * ids and enums only (founder answer Q3), never the ask text, a hash of it or a user id. `router_none` is reserved for the step 6 router;
 * `not_in_class` (the project's class hides the widget) is recorded by the Next ask route (src/server/studio/ask.ts, C5) through
 * POST /studio/capability-misses; the browser repeats the class check but records nothing. The SQL CHECK lists are guarded by a drift test.
 */
export const MISS_REASONS = ["no_match", "not_showable", "not_in_class", "router_none"] as const;
export const MISS_GROUPS = [...WIDGET_GROUP_IDS, "none"] as const;
/**
 * A cross-project bucket is shown only when at least this many distinct non-internal owners (app.projects.owner_user_id) share it,
 * the rule of inbox/store.ts countsAsOwner. The store clamps to it, so a caller cannot go below.
 */
export const CROSS_PROJECT_MIN = 5;
export const CAPABILITY_MISSES_RETENTION_DAYS = 90;

const WIDGET_IDS = WIDGETS_DATA.map((w) => w.id) as [MirroredWidgetId, ...MirroredWidgetId[]];

export const MissInputSchema = z.strictObject({
  widgetGroup: z.enum(MISS_GROUPS),
  closestWidgetId: z.union([z.enum(WIDGET_IDS), z.literal("none")]),
  reason: z.enum(MISS_REASONS),
});
export type MissInput = z.infer<typeof MissInputSchema>;
export type MissRow = MissInput & { day: string; n: number };
export type MissBucket = MissRow & { owners: number };

export const MissProjectId = ProjectId;
/** Inclusive UTC day range, YYYY-MM-DD. */
export const DayRange = z.strictObject({ from: z.iso.date(), to: z.iso.date() });
export type DayRange = z.infer<typeof DayRange>;
/** The caller's floor of owners for a cross-project bucket; the store still clamps it to CROSS_PROJECT_MIN. */
export const MinOwners = z.number().int().min(0);
export const PruneMisses = z.strictObject({ before: z.date(), limit: z.number().int().min(1).max(50_000) });

/** The UTC day of `now`, YYYY-MM-DD. */
export const utcDay = (now: Date) => now.toISOString().slice(0, 10);
