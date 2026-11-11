import { MODELS, type ModelFilter, type RangeDays } from "../data";

type Raw = string | string[] | undefined;
const first = (v: Raw): string | undefined => (Array.isArray(v) ? v[0] : v);

/** Same rules as the shell: 7 or 90, anything else is 30. */
export function parseRange(v: Raw): RangeDays {
  const s = first(v);
  return s === "7" ? 7 : s === "90" ? 90 : 30;
}

/** A known model id, otherwise "all". */
export function parseModel(v: Raw): ModelFilter {
  const s = first(v);
  return MODELS.some((m) => m.id === s) ? (s as ModelFilter) : "all";
}
