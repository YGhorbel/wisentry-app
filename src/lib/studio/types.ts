/**
 * Data contract for Wisentry Studio (brick ST1, issue #129). The team builds every screen (UI bricks); this file is only the shapes the
 * agents server will return (playground threads, result cards, panel items, schedule rows, plugin rows, library items).
 * Same pattern as `src/lib/dashboard/report.ts`: types, zod schemas for boundaries, and labelled SAMPLE data in `sample.ts`.
 * The agent never invents layout or data: it picks a showable `widgetId` (`AskSelectionSchema`, `src/lib/studio/ask.ts`) and our
 * code fills `data` in `visualise()` (#158 D8.2).
 */
import { z } from "zod";
import { WIDGET_IDS, type WidgetId } from "@/lib/dashboard/widget-registry";

const isoDate = z.iso.datetime();
const widgetId = z.custom<WidgetId>((v) => typeof v === "string" && (WIDGET_IDS as string[]).includes(v), "unknown widget id");

/** Where a panel item's numbers came from. `kind: "sample"` keeps the SAMPLE label until real data is connected. */
export const PanelSourceSchema = z.object({ kind: z.enum(["sample", "visibility_runs", "listener", "search_console", "ga4", "bing", "crawl"]), label: z.string().min(1) });
export type PanelSource = z.infer<typeof PanelSourceSchema>;

/** What the "visualise" tool returns and the right panel shows: one widget, its data, its source and when it was last refreshed. */
export const PanelItemSchema = z.object({
  id: z.string().min(1), widgetId, title: z.string().min(1),
  /** Widget-specific payload; the widget component owns its shape (ST2 narrows it per widget). */
  data: z.record(z.string(), z.unknown()),
  source: PanelSourceSchema, refreshedAt: isoDate, sample: z.boolean(),
});
export type PanelItem = z.infer<typeof PanelItemSchema>;

/** The "Share of voice, 30 days. Open" card in a chat message. Closing the panel never loses it: the card stays in the chat. */
export const ResultCardSchema = z.object({ id: z.string().min(1), widgetId, title: z.string().min(1), panelItemId: z.string().min(1) });
export type ResultCard = z.infer<typeof ResultCardSchema>;

export const PlaygroundMessageSchema = z.object({
  id: z.string().min(1), role: z.enum(["user", "agent"]), text: z.string().min(1), createdAt: isoDate,
  /** Ledger claim ids behind the agent's statements (Verifier output). Empty for user messages. */
  claimIds: z.array(z.string()), resultCards: z.array(ResultCardSchema),
});
export type PlaygroundMessage = z.infer<typeof PlaygroundMessageSchema>;

/** One row of the Playgrounds list. */
export const PlaygroundSummarySchema = z.object({ id: z.string().min(1), title: z.string().min(1), pinned: z.boolean(), updatedAt: isoDate });
export type PlaygroundSummary = z.infer<typeof PlaygroundSummarySchema>;

/** `/studio/p/[id]`: the thread plus every result opened in this chat (panel tabs). */
export const PlaygroundViewSchema = PlaygroundSummarySchema.extend({
  projectId: z.string().min(1), messages: z.array(PlaygroundMessageSchema), panelItems: z.array(PanelItemSchema),
});
export type PlaygroundView = z.infer<typeof PlaygroundViewSchema>;

/** The seven system jobs of `agents/src/mastra/schedules.ts`. User-defined prompts are a later brick, so `kind` is only "system" for now. */
export const SCHEDULE_JOBS = ["listener", "visibility", "page_watch", "monitor", "seo_crawl", "gsc_pull", "bing_pull"] as const;
export type ScheduleJob = (typeof SCHEDULE_JOBS)[number];
export const ScheduleRowSchema = z.object({
  job: z.enum(SCHEDULE_JOBS), kind: z.literal("system"), label: z.string().min(1),
  status: z.enum(["on", "off"]), nextRunAt: isoDate.nullable(),
});
export type ScheduleRow = z.infer<typeof ScheduleRowSchema>;

/** The integrations Wisentry already has. A row never carries a key, token or file path: only whether it is set up. */
export const PLUGIN_IDS = ["gsc", "bing", "ga4", "linkup"] as const;
export type PluginId = (typeof PLUGIN_IDS)[number];
export const PluginRowSchema = z.object({
  id: z.enum(PLUGIN_IDS), name: z.string().min(1), description: z.string().min(1),
  status: z.enum(["configured", "not_configured"]),
});
export type PluginRow = z.infer<typeof PluginRowSchema>;

/** Library tab rows. Storage for docs and sheets is a later brick; `board` is the pinned-results item. */
export const LibraryItemSchema = z.object({
  id: z.string().min(1), kind: z.enum(["doc", "sheet", "board"]), name: z.string().min(1),
  origin: z.enum(["playground", "upload", "pinned"]), updatedAt: isoDate,
});
export type LibraryItem = z.infer<typeof LibraryItemSchema>;

type Sample = { sample: true };
export type StudioPlaygrounds = Sample & { rows: PlaygroundSummary[] };
export type StudioSchedules = Sample & { rows: ScheduleRow[] };
export type StudioPlugins = Sample & { rows: PluginRow[] };
export type StudioLibrary = Sample & { items: LibraryItem[] };
