/** The answer engines the dashboard shows (its model filter ids) and whether we may query them. V2-c adds price, cadence and the API target per engine. */
export type Terms = "ok" | "internal_test_only" | "needs_review" | "blocked";
/** `webSearch: false`: the engine answers without web search, so it returns no citations; such an engine never feeds won-lost. */
export type EngineDef = { id: string; label: string; terms: Terms; webSearch?: false };

export const ENGINES: readonly EngineDef[] = [
  { id: "chatgpt", label: "ChatGPT", terms: "needs_review" },
  { id: "claude", label: "Claude", terms: "needs_review" },
  { id: "gemini", label: "Gemini", terms: "blocked" }, // H34a: grounding terms forbid caching or analysing grounded results (#170)
  { id: "perplexity", label: "Perplexity", terms: "needs_review" },
  { id: "gemini-ungrounded", label: "Gemini (test engine, no web search)", terms: "internal_test_only", webSearch: false }, // free tier, no grounding, no citations; internal tests only
  { id: "google-ai-overview", label: "AI Overviews", terms: "blocked" }, // scraping vendors: terms check pending
];

export const findEngine = (id: string): EngineDef | undefined => ENGINES.find((e) => e.id === id);
/** A founder may switch an engine on unless its terms are blocked. Whether a run may actually ask it is decided per run type (V2-c). */
export const isSelectableEngine = (id: string): boolean => {
  const e = findEngine(id);
  return !!e && e.terms !== "blocked";
};
