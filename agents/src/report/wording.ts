/**
 * Wording rules shared by the opportunities writer (V3-d) and the report (brick 7). A claim or sentence is checked against its cited quotes alone,
 * so counts, absences and totals cannot come from the model: they are made by code and shown beside the text.
 */
export const numbersIn = (s: string): string[] => s.match(/\d+/g) ?? [];

/** Words that state an absence or a total. A single quote cannot show them (V3-d item 97: 7 of 7 such claims failed the independent judge). */
export const UNCHECKABLE = /\b(never|only|always|every|everyone|none|nobody|no one|absent|missing|fewer|more often|most)\b/i;
