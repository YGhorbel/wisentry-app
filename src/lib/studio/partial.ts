/**
 * Partial answers for the ask-first Studio (#177 Q17, approved in #182): answer what it can and name what it cannot. Pure, no model.
 * The answered part is the matched intent; the missing parts come from a fixed table of topics the Studio cannot answer yet, found
 * with the same matching as `intents.ts` (lowercase, non-letters/digits to one space, a keyword matches where a word starts).
 * Data, never instructions: the question text is only compared, never logged or stored.
 */
import type { Intent } from "./intents";

export type NotYetTopic = { id: "why" | "revenue" | "traffic"; name: string; note: string; keywords: readonly string[] };

/** Topics the Studio cannot answer yet, in the order they are shown. Notes are fixed copy. */
export const NOT_YET: readonly NotYetTopic[] = [
  { id: "why", name: "Why AI answers say this", note: "Waits for the AI claims check.", keywords: ["why"] },
  { id: "revenue", name: "Revenue", note: "Not connected yet.", keywords: ["revenue", "sales", "mrr"] },
  { id: "traffic", name: "Site traffic", note: "Not connected yet.", keywords: ["traffic", "visitors"] },
];

export type PartialAnswer = { answered: Intent | null; missing: NotYetTopic[] };

const pad = (text: string): string => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
const KEYS = NOT_YET.map((t) => ({ topic: t, keys: t.keywords.map((k) => pad(k).trimEnd()) }));

/**
 * What a question's matched `intent` answers, and which topics in `NOT_YET` it asks about but cannot get yet (each once, table order).
 * With no matched intent nothing is answered, so `missing` is empty: that is a "can't answer", not a partial answer.
 */
export function partialAnswer(text: string, intent: Intent | null): PartialAnswer {
  if (!intent) return { answered: null, missing: [] };
  const q = pad(text);
  return { answered: intent, missing: KEYS.filter(({ keys }) => keys.some((k) => q.includes(k))).map(({ topic }) => topic) };
}
