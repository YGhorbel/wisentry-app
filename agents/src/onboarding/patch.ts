import { BriefSchema, type Brief } from "../brief/schema";
import { scanForInjection } from "../brief/injection";
import { normalizeMessage, redactPii } from "./detect";
import { filterItems, supportText } from "../brief/support";
import { LIST_FIELDS, OBJECTIVES, PATCH_FIELDS, type BriefPatch, type Inferred, type PatchField } from "./schema";

const isList = (f: PatchField): f is (typeof LIST_FIELDS)[number] => (LIST_FIELDS as readonly string[]).includes(f);
export type Rejection = { field: PatchField; rule: "text_not_in_message" | "item_not_in_message" | "empty" };

const objectiveFor = (v: string) => OBJECTIVES.find((o) => o === v.trim().toLowerCase());

/**
 * Applies a founder's patch. Everything the founder states is `confirmed`. When `message` is given the value must be
 * backed by those words (the model may reword, not invent); chip and edit input has no message and is taken as typed.
 */
export function applyPatch(brief: Brief, patch: BriefPatch, opts: { message?: string } = {}): { brief: Brief; applied: PatchField[]; rejected: Rejection[] } {
  const out = { ...brief } as Record<string, unknown>;
  const applied: PatchField[] = [];
  const rejected: Rejection[] = [];
  for (const f of PATCH_FIELDS) {
    const v = patch[f];
    if (v === undefined) continue;
    if (isList(f)) {
      const items = [...new Set((v as string[]).map((x) => x.trim()).filter(Boolean))];
      const { kept } = opts.message === undefined ? { kept: items } : filterItems(items, opts.message);
      if (items.length === 0 || kept.length === 0) { rejected.push({ field: f, rule: items.length === 0 ? "empty" : "item_not_in_message" }); continue; }
      if (kept.length < items.length) rejected.push({ field: f, rule: "item_not_in_message" });
      out[f] = { status: "confirmed", value: kept };
    } else {
      const s = String(v).trim();
      if (!s) { rejected.push({ field: f, rule: "empty" }); continue; }
      const mapped = f === "objective" ? objectiveFor(s) : undefined;
      if (opts.message !== undefined && !mapped && !supportText(s, opts.message)) { rejected.push({ field: f, rule: "text_not_in_message" }); continue; }
      out[f] = { status: "confirmed", value: mapped ?? s };
    }
    applied.push(f);
  }
  if (applied.length === 0) return { brief, applied, rejected };
  return { brief: BriefSchema.parse({ ...out, createdBy: "guide" }), applied, rejected };
}

/** "Yes, that's right": what the site said about the product is now confirmed. Values and quotes stay. */
export function confirmSite(brief: Brief): Brief {
  const out = { ...brief } as Record<string, unknown>;
  for (const f of ["product", "oneLiner", "audience", "problem"] as const) if (brief[f].status === "observed") out[f] = { ...brief[f], status: "confirmed" };
  return BriefSchema.parse({ ...out, createdBy: "guide" });
}

/** "Not quite": the site reading is wrong, so the observed text fields go back to missing and the Guide asks again. */
export function rejectSite(brief: Brief): Brief {
  const out = { ...brief } as Record<string, unknown>;
  for (const f of ["product", "oneLiner", "audience", "problem"] as const) if (brief[f].status === "observed") out[f] = { status: "missing" };
  return BriefSchema.parse({ ...out, createdBy: "guide" });
}

/** Finalize only: fills fields that are still `missing`, labels them inferred with a basis. Never touches anything the founder or the page set. */
export function applyInferred(brief: Brief, inferred: Inferred): { brief: Brief; filled: PatchField[] } {
  const out = { ...brief } as Record<string, unknown>;
  const filled: PatchField[] = [];
  for (const { field, value, basis } of inferred.fields) {
    if ((brief[field as keyof Brief] as { status: string }).status !== "missing") continue;
    // Model output is bounded here, so one oversized value can never make the whole save fail.
    const v = isList(field) ? (Array.isArray(value) ? value : [value]).map((x) => x.trim().slice(0, 120)).filter(Boolean).slice(0, 30) : (Array.isArray(value) ? value.join(", ") : value).trim().slice(0, 500);
    if (v.length === 0) continue;
    out[field] = { status: "inferred", value: v, confidence: 0.5, basis: basis.slice(0, 160) };
    filled.push(field);
  }
  const parsed = filled.length ? BriefSchema.safeParse({ ...out, createdBy: "inference" }) : null;
  return parsed?.success ? { brief: parsed.data, filled } : { brief, filled: [] };
}

/** Panel and chip edits get the same cleaning as chat: PII redacted, instruction-like text refused. Returns null when the value must not be stored. */
export function cleanEditValue(value: string | string[]): string | string[] | null {
  const clean = (x: string) => redactPii(normalizeMessage(x)).text;
  const items = (Array.isArray(value) ? value : [value]).map(clean);
  if (items.some((x) => scanForInjection(x).length > 0)) return null;
  return Array.isArray(value) ? items : items[0];
}
