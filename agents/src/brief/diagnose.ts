import type { z } from "zod";
import { ExtractionSchema } from "./schema";

/** Why an extractor answer could not be used, in shape terms only (no field values). Used by the eval on `kind: "fallback"`. */
export type FormatDiagnosis = {
  length: number;
  fenced: boolean; // wrapped in a ``` code block
  proseAround: boolean; // text before the first { or after the last }
  json: "ok" | "ok_after_trim" | "invalid" | "none"; // "ok_after_trim": parses once fences and prose are cut off
  schemaIssues: Array<{ path: string; code: string; expected?: string }>; // at most 20
};

export function diagnoseUnparsed(text: string, schema: z.ZodType = ExtractionSchema): FormatDiagnosis {
  const t = text.trim();
  const fenced = /^```/.test(t) || /```\s*$/.test(t);
  const first = t.indexOf("{"), last = t.lastIndexOf("}");
  const base = { length: text.length, fenced, proseAround: first > 0 || (last >= 0 && last < t.length - 1), schemaIssues: [] as FormatDiagnosis["schemaIssues"] };
  if (first < 0) return { ...base, json: "none" };
  if (last < first) return { ...base, json: "invalid" }; // opened but never closed: usually cut off at the output-token cap
  let value: unknown, json: FormatDiagnosis["json"];
  try { value = JSON.parse(t); json = "ok"; } catch {
    try { value = JSON.parse(t.slice(first, last + 1)); json = "ok_after_trim"; } catch { return { ...base, json: "invalid" }; }
  }
  const r = schema.safeParse(value);
  const schemaIssues = r.success ? [] : r.error.issues.slice(0, 20).map((i) => ({
    path: i.path.join("."), code: i.code, ...("expected" in i && typeof i.expected === "string" ? { expected: i.expected } : {}),
  }));
  return { ...base, json, schemaIssues };
}
