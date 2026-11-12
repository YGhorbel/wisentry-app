import { ExtractionSchema, missing, type Extraction } from "./schema";

/** Why one field of an extractor answer was repaired. Ids only, never values. */
export type RepairReason = "empty_placeholder" | "field_invalid" | "field_absent";
export type Repair = { field: keyof Extraction; reason: RepairReason };

const FIELDS = Object.keys(ExtractionSchema.shape) as Array<keyof Extraction>;

/** JSON out of a model answer: as is, or the outermost {...} once a code fence or prose around it is cut off. */
export function parseJsonLoose(text: string): unknown {
  const t = text.trim();
  try { return JSON.parse(t); } catch { /* try the outermost object */ }
  const first = t.indexOf("{"), last = t.lastIndexOf("}");
  if (first < 0 || last < first) return undefined;
  try { return JSON.parse(t.slice(first, last + 1)); } catch { return undefined; }
}

const isEmpty = (v: unknown) => v === null || v === "" || (Array.isArray(v) && v.length === 0);

/**
 * Field-by-field rescue of an answer that failed the whole-object schema (found on Bedrock, 04 item 92): one sloppy field used to throw
 * away the whole Brief. (1) A `missing` field with empty placeholders (`value: []`, `quote: ""`, nulls) is plain `missing`. (2) A field that
 * still breaks its own schema becomes `missing`. Nothing is invented: a kept field passed its own schema unchanged, and the caller still runs
 * the quote and support checks on it. Returns null when the text holds no extraction object at all.
 */
export function salvageExtraction(text: string): { extraction: Extraction; repairs: Repair[] } | null {
  const obj = parseJsonLoose(text);
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return null;
  const raw = obj as Record<string, unknown>;
  if (!FIELDS.some((f) => raw[f] && typeof raw[f] === "object")) return null;
  const repairs: Repair[] = [];
  const out = {} as Record<keyof Extraction, unknown>;
  for (const field of FIELDS) {
    const v = raw[field];
    if (!v || typeof v !== "object" || Array.isArray(v)) {
      out[field] = missing();
      repairs.push({ field, reason: v === undefined ? "field_absent" : "field_invalid" });
      continue;
    }
    const f = { ...(v as Record<string, unknown>) };
    let placeholder = false;
    for (const k of Object.keys(f)) if (f[k] === null) { delete f[k]; placeholder = true; }
    if (f.status === "missing") {
      for (const k of ["value", "quote"] as const) if (k in f && isEmpty(f[k])) { delete f[k]; placeholder = true; }
      delete f.confidence; // a confidence on a missing field means nothing
    }
    const parsed = ExtractionSchema.shape[field].safeParse(f);
    if (parsed.success) {
      out[field] = parsed.data;
      if (placeholder) repairs.push({ field, reason: "empty_placeholder" });
    } else {
      out[field] = missing();
      repairs.push({ field, reason: "field_invalid" });
    }
  }
  return { extraction: ExtractionSchema.parse(out), repairs };
}
