import type { MirroredWidgetId } from "../registry/widgets-data";

/**
 * Founder chat step 6, stage 1: the showable rows of the Next intent map (`src/lib/studio/intents.ts`), in that file's order, so the
 * first match here is the first showable match there. Only showable widgets: a keyword for a dashboard-only widget is Next's business.
 * Keep in step with Next by hand; a root mirror test is open (step 10).
 */
export const ROUTER_KEYWORDS: readonly { widgetId: MirroredWidgetId; keywords: readonly string[] }[] = [
  { widgetId: "competitor-changes", keywords: ["competitor moved", "competitor change", "competitors change", "competitor page"] },
  { widgetId: "share", keywords: ["share of voice", "sov", "vs competitors", "compare", "over us", "instead of"] },
  { widgetId: "visibility", keywords: ["showing up", "visible", "visibility", "mentioned"] },
  { widgetId: "sentiment", keywords: ["sentiment", "talk about me", "tone", "positive", "negative"] },
];
