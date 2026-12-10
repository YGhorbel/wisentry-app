import type { Answer } from "./content";

/** Sentiment fills for the dashboard charts. They use the semantic status roles from app-theme.css (#246 section 2.3),
 *  never a `--chart-N` slot: the chart palette is categorical, so a remap there once turned negative green. */
export const SENTIMENT_COLORS: Record<Answer["sentiment"], string> = {
  positive: "var(--app-success)",
  mixed: "var(--app-warning)",
  neutral: "var(--app-neutral)",
  negative: "var(--app-danger)",
};
