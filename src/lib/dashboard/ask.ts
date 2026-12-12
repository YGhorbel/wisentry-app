/**
 * "Ask about this" on Board widgets (issue #246 B10, journey step 8): the question a widget opens Studio with. Opening
 * only prefills the composer through `?q=`; nothing is sent. The question is our own fixed text, never user data.
 */
import { matchIntent } from "@/lib/studio/intents";
import { ASK_PROMPTS } from "@/lib/studio/sample";
import { isShowable } from "@/lib/studio/showable";
import { studioHref } from "./personas";
import { WIDGET_GROUPS, getWidget, type WidgetId } from "./widget-registry";

/** A title placed mid-sentence: "Responses" becomes "responses", but "KPI cards" and "SoV leaderboard" keep their case. */
function midSentence(title: string): string {
  const first = title.split(" ")[0] ?? "";
  return first.slice(1) === first.slice(1).toLowerCase() ? title.charAt(0).toLowerCase() + title.slice(1) : title;
}

/**
 * Widgets Studio can draw ask their fixed prompt. Others ask about their title when that routes to the widget itself,
 * else their group's question, so Studio answers the closest view instead of guessing (tests/app-crosslinks.test.tsx).
 */
export function askQuestionFor(id: WidgetId): string {
  if (isShowable(id)) return ASK_PROMPTS[id];
  const meta = getWidget(id);
  const byTitle = `Tell me about ${midSentence(meta.title)}`;
  if (matchIntent(byTitle)?.widgetId === id) return byTitle;
  return WIDGET_GROUPS.find((g) => g.id === meta.group)?.question ?? byTitle;
}

/** `/studio?q=<question>` for a widget. */
export function askHref(id: WidgetId): string {
  return studioHref(askQuestionFor(id));
}
