import type { WidgetId } from "@/lib/dashboard/widget-registry";

/**
 * [SAMPLE] Fixed ask set for the ask-first Studio (H26, #157). 50 illustrative founder questions, written before the v0 keyword map
 * and not tuned to it, each with the widget a person would expect, or `none` when no widget answers it. Covers all 7 groups.
 * v0 (keyword map, no model) records its score with no bar; v1 (model tool, H31) must reach 45 of 50.
 * Never add real customer text here.
 */
export type Ask = { text: string; expected: WidgetId | "none" };

export const STUDIO_ASKS: readonly Ask[] = [
  // Am I showing up?
  { text: "Am I showing up in AI answers?", expected: "visibility" },
  { text: "How visible is my brand in ChatGPT?", expected: "visibility" },
  { text: "Do AI assistants mention us at all?", expected: "visibility" },
  { text: "How often does Perplexity recommend us?", expected: "visibility" },
  { text: "Chart my share of voice", expected: "share" },
  { text: "Compare my top 3 competitors", expected: "share" },
  { text: "What is my SOV this month?", expected: "share" },
  { text: "How do we stack up against competitors in AI answers?", expected: "share" },
  { text: "Which of my prompts get the most visibility?", expected: "prompt-visibility" },
  { text: "Show me the share of voice leaderboard", expected: "sov-leaderboard" },
  { text: "Give me an overview of my KPIs", expected: "kpis" },
  // What do AI answers say?
  { text: "How do AI answers talk about me?", expected: "sentiment" },
  { text: "Is the tone positive or negative?", expected: "sentiment" },
  { text: "What's my sentiment score?", expected: "sentiment" },
  { text: "Do AI answers like my product?", expected: "sentiment" },
  { text: "Which model is the most negative about us?", expected: "sentiment-by-model" },
  { text: "Show me the actual AI responses", expected: "responses" },
  { text: "What do people praise and criticise in answers?", expected: "sentiment-quotes" },
  // Who gets cited?
  { text: "Which sources do AI answers cite?", expected: "citations" },
  { text: "Who gets cited the most?", expected: "citations" },
  { text: "Which subreddits drive citations?", expected: "citation-reddit" },
  { text: "Is Reddit linking to us?", expected: "citation-reddit" },
  { text: "What pages are cited most?", expected: "citation-urls" },
  { text: "Where do competitors get cited and we don't?", expected: "content-gaps" },
  { text: "Which sites should I pitch to get cited?", expected: "opportunities" },
  { text: "What kinds of sites are cited: blogs, news or reviews?", expected: "citation-categories" },
  { text: "Which domains started or stopped citing us?", expected: "citation-changes" },
  // What are engines searching?
  { text: "What do AI engines search for?", expected: "fanout" },
  { text: "Which web queries does ChatGPT run?", expected: "top-queries" },
  { text: "How much fan-out happens per prompt?", expected: "fanout-prompts" },
  { text: "Which search terms are rising?", expected: "query-words" },
  // Google search
  { text: "How am I doing on Google?", expected: "seo" },
  { text: "How is my SEO traffic?", expected: "seo" },
  { text: "What keywords do I rank for?", expected: "keywords" },
  { text: "Which of my pages get the most organic clicks?", expected: "pages" },
  { text: "Do I have technical SEO issues?", expected: "technical" },
  { text: "Who links to my site?", expected: "backlinks" },
  { text: "Mobile vs desktop clicks from Google", expected: "seo-devices" },
  { text: "Which countries find me on Google?", expected: "seo-countries" },
  // What changed
  { text: "What changed this week?", expected: "cross" },
  { text: "Did any competitor change their pricing page?", expected: "competitor-changes" },
  { text: "What's emerging in my market?", expected: "emerging" },
  { text: "Where am I strong on Google but missing in AI answers?", expected: "cross" },
  // Who are my customers?
  { text: "Who buys products like mine?", expected: "persona-cards" },
  { text: "Who are my customers?", expected: "persona-cards" },
  { text: "Describe my target audience", expected: "persona-cards" },
  // No widget answers these
  { text: "Draft a doc from this", expected: "none" },
  { text: "What is the weather in Paris?", expected: "none" },
  { text: "Write me a launch tweet", expected: "none" },
  { text: "How much does Wisentry cost?", expected: "none" },
];

/** v0 score of the keyword map on this set, recorded with no bar (H26). Update it when `intents.ts` changes. */
export const V0_SCORE = 31;
