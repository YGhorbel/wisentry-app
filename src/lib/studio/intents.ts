/**
 * v0 intent map for the ask-first Studio (H26, AF1; #158 D8.2 and D8.5, #159 section 7). No model: a keyword map, case-insensitive,
 * where the first rule that matches wins. Rules are ordered most specific first (a per-widget phrase before its group's lead words).
 * One lead intent per group (its widget answers the group's lead question in `WIDGET_GROUPS`); H28 links chips with `?intent=<id>`.
 *
 * Matching: the question and each keyword are lowercased and every run of non-letters/digits becomes one space, so "Fan-out" and
 * "fan out" are the same. A keyword matches where a word starts ("cite" matches "cited" but not "excited"), which is a refinement of
 * plain substring matching that keeps short keywords from firing inside other words.
 *
 * `matchIntent` returns the intent, whatever its widget; the caller (H28) draws it only when the widget is in `STUDIO_SHOWABLE` and
 * otherwise shows "can't answer" with `closest` chips. Data, never instructions: the question text is only compared, never logged.
 */
import { WIDGET_IDS, WIDGET_REGISTRY, type WidgetId } from "@/lib/dashboard/widget-registry";
import { STUDIO_SHOWABLE } from "./showable";

export type Intent = { id: string; widgetId: WidgetId; keywords: readonly string[]; lead?: true };

const rule = (id: string, widgetId: WidgetId, keywords: readonly string[], lead?: true): Intent =>
  lead ? { id, widgetId, keywords, lead } : { id, widgetId, keywords };

export const INTENTS: readonly Intent[] = [
  // Who are my customers?
  rule("customers", "persona-cards", ["persona", "who buys", "customers"], true),
  // Specific phrases first, so they win over a group's lead words.
  rule("reddit", "citation-reddit", ["reddit", "subreddit"]),
  rule("competitor-changes", "competitor-changes", ["competitor moved", "competitor change", "competitors change", "competitor page"]),
  rule("seo-vs-geo", "cross", ["seo vs geo", "cross channel"]),
  rule("citation-changes", "citation-changes", ["citation change"]),
  rule("content-gaps", "content-gaps", ["content gap"]),
  rule("citation-opportunities", "opportunities", ["opportunities"]),
  rule("citation-categories", "citation-categories", ["citation categor"]),
  rule("citation-page-types", "citation-page-types", ["page type"]),
  rule("citation-urls", "citation-urls", ["citation url", "top citation"]),
  // Who gets cited?
  rule("citations", "citations", ["cite", "citation", "sources", "links to"], true),
  rule("sov-leaderboard", "sov-leaderboard", ["leaderboard"]),
  rule("sentiment-by-model", "sentiment-by-model", ["sentiment by model", "by model"]),
  rule("sentiment-quotes", "sentiment-quotes", ["praise", "criticism", "quotes"]),
  rule("responses", "responses", ["responses"]),
  rule("share", "share", ["share of voice", "sov", "vs competitors", "compare", "over us", "instead of"]),
  rule("prompt-visibility", "prompt-visibility", ["prompt visibility"]),
  rule("landscape", "landscape", ["landscape"]),
  rule("kpis", "kpis", ["kpi", "overview"]),
  rule("fanout-prompts", "fanout-prompts", ["fan out by prompt", "by prompt"]),
  rule("top-queries", "top-queries", ["top queries", "web queries"]),
  rule("query-words", "query-words", ["query word"]),
  // What are engines searching?
  rule("fanout", "fanout", ["search for", "queries", "fan out"], true),
  rule("seo-devices", "seo-devices", ["device"]),
  rule("seo-countries", "seo-countries", ["country", "countries"]),
  rule("seo-keywords", "keywords", ["seo keyword"]),
  rule("seo-pages", "pages", ["seo page"]),
  rule("technical-seo", "technical", ["technical"]),
  rule("backlinks", "backlinks", ["backlink"]),
  // Google search
  rule("seo", "seo", ["google", "seo", "rank", "keywords"], true),
  // Am I showing up?
  rule("visibility", "visibility", ["showing up", "visible", "visibility", "mentioned"], true),
  // What do AI answers say?
  rule("sentiment", "sentiment", ["sentiment", "talk about me", "tone", "positive", "negative"], true),
  rule("emerging", "emerging", ["emerging"]),
  // What changed (generic words last, so a specific rule above wins)
  rule("what-changed", "cross", ["changed", "this week", "new"], true),
];

/** Lowercase, every run of non-letters/digits to one space, padded so a keyword can be anchored at a word start. */
function pad(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
}

const PADDED = INTENTS.map((i) => ({ intent: i, keys: i.keywords.map((k) => pad(k).trimEnd()) }));

export function matchIntent(text: string): Intent | null {
  const q = pad(text);
  if (q.trim() === "") return null;
  for (const { intent, keys } of PADDED) if (keys.some((k) => q.includes(k))) return intent;
  return null;
}

const STOPWORDS = new Set([
  "the", "and", "for", "are", "was", "how", "who", "what", "which", "where", "when", "why", "does", "did", "can", "you", "your",
  "our", "about", "with", "from", "this", "that", "they", "them", "their", "have", "has", "get", "gets", "show", "tell", "give",
  "most", "much", "many", "any", "all", "out", "per", "not", "don", "mine", "like", "doing", "chart",
]);

const words = (text: string): string[] => pad(text).trim().split(" ").filter((w) => w.length >= 3 && !STOPWORDS.has(w));

/** Each widget's vocabulary: the words of its intents' keywords, its title and its id. */
const VOCAB: ReadonlyMap<WidgetId, readonly string[]> = new Map(
  WIDGET_IDS.map((id) => {
    const own = INTENTS.filter((i) => i.widgetId === id).flatMap((i) => i.keywords.flatMap(words));
    return [id, [...new Set([...own, ...words(WIDGET_REGISTRY[id].title), ...words(id)])]];
  }),
);

const overlap = (tokens: readonly string[], id: WidgetId): number =>
  tokens.filter((t) => VOCAB.get(id)!.some((v) => v.startsWith(t) || t.startsWith(v))).length;

/**
 * The `n` closest widgets for a question (#159 section 5): the matched intent's widget and widgets sharing words with the question
 * first (most shared words first), then widgets in the same group as the best one, then the showable widgets, then registry order.
 * Always `n` distinct ids (when `n` is at most the number allowed). The caller labels any id outside `STUDIO_SHOWABLE` "Opens in dashboard".
 * C5: `allowed` (the project's class view) drops every widget outside it; without it nothing is dropped.
 */
export function closest(text: string, n = 3, allowed?: ReadonlySet<string>): WidgetId[] {
  if (n <= 0) return [];
  const tokens = words(text);
  const out: WidgetId[] = [];
  const add = (id: WidgetId) => {
    if (out.length < n && !out.includes(id) && (!allowed || allowed.has(id))) out.push(id);
  };
  const matched = matchIntent(text);
  if (matched) add(matched.widgetId);
  WIDGET_IDS.map((id) => ({ id, score: overlap(tokens, id) }))
    .filter((s) => s.score > 0)
    .sort((a, b) => b.score - a.score)
    .forEach((s) => add(s.id));
  const first = out[0];
  if (first) WIDGET_IDS.filter((id) => WIDGET_REGISTRY[id].group === WIDGET_REGISTRY[first].group).forEach(add);
  STUDIO_SHOWABLE.forEach(add);
  WIDGET_IDS.forEach(add);
  return out;
}
