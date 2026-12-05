/**
 * Mirror of the Next widget registry (H26, #158 D8.1). `src/lib/dashboard/widget-registry.ts` is the only owner: it holds the layout,
 * titles and groups; `src/lib/studio/showable.ts` holds the showable set. This file copies the ids, groups and showable flags so the
 * agents registry (D2) and the v1 `visualise` tool enum (H31) can read them, since agents cannot import `@/` (finding 4).
 *
 * It has no imports on purpose: the root test `tests/widget-registry-mirror.test.ts` imports it by relative path and fails on any drift.
 * Change the Next files first, then this one, in the same PR.
 */
export const WIDGET_GROUP_IDS = ["showing-up", "ai-answers", "cited", "engines", "google", "changed", "customers"] as const;
export const WIDGET_STUDIO = ["showable", "dashboard_only"] as const;

export type MirroredGroup = (typeof WIDGET_GROUP_IDS)[number];
export type MirroredStudio = (typeof WIDGET_STUDIO)[number];

/** In `WIDGET_IDS` order. */
export const WIDGETS_DATA = [
  { id: "kpis", group: "showing-up", studio: "dashboard_only" },
  { id: "cross", group: "changed", studio: "dashboard_only" },
  { id: "emerging", group: "changed", studio: "dashboard_only" },
  { id: "competitor-changes", group: "changed", studio: "dashboard_only" },
  { id: "won-lost", group: "changed", studio: "dashboard_only" },
  { id: "persona-cards", group: "customers", studio: "dashboard_only" },
  { id: "landscape", group: "showing-up", studio: "dashboard_only" },
  { id: "visibility", group: "showing-up", studio: "showable" },
  { id: "share", group: "showing-up", studio: "showable" },
  { id: "prompt-visibility", group: "showing-up", studio: "dashboard_only" },
  { id: "sov-leaderboard", group: "showing-up", studio: "dashboard_only" },
  { id: "sentiment", group: "ai-answers", studio: "showable" },
  { id: "sentiment-by-model", group: "ai-answers", studio: "dashboard_only" },
  { id: "responses", group: "ai-answers", studio: "dashboard_only" },
  { id: "sentiment-quotes", group: "ai-answers", studio: "dashboard_only" },
  { id: "citations", group: "cited", studio: "dashboard_only" },
  { id: "citation-categories", group: "cited", studio: "dashboard_only" },
  { id: "citation-page-types", group: "cited", studio: "dashboard_only" },
  { id: "citation-urls", group: "cited", studio: "dashboard_only" },
  { id: "citation-changes", group: "cited", studio: "dashboard_only" },
  { id: "content-gaps", group: "cited", studio: "dashboard_only" },
  { id: "opportunities", group: "cited", studio: "dashboard_only" },
  { id: "citation-reddit", group: "cited", studio: "dashboard_only" },
  { id: "fanout", group: "engines", studio: "dashboard_only" },
  { id: "fanout-prompts", group: "engines", studio: "dashboard_only" },
  { id: "top-queries", group: "engines", studio: "dashboard_only" },
  { id: "query-words", group: "engines", studio: "dashboard_only" },
  { id: "seo", group: "google", studio: "dashboard_only" },
  { id: "seo-devices", group: "google", studio: "dashboard_only" },
  { id: "seo-countries", group: "google", studio: "dashboard_only" },
  { id: "keywords", group: "google", studio: "dashboard_only" },
  { id: "pages", group: "google", studio: "dashboard_only" },
  { id: "technical", group: "google", studio: "dashboard_only" },
  { id: "backlinks", group: "google", studio: "dashboard_only" },
] as const satisfies readonly { id: string; group: MirroredGroup; studio: MirroredStudio }[];

export type MirroredWidgetId = (typeof WIDGETS_DATA)[number]["id"];

/** The showable ids, in `WIDGETS_DATA` order: the v1 `visualise` tool input enum (H31). */
export const SHOWABLE_WIDGET_IDS: readonly MirroredWidgetId[] = WIDGETS_DATA.filter((w) => w.studio === "showable").map((w) => w.id);
