/** Client-side shapes of what the Guide streams. They mirror agents/src/onboarding (panelState, Chip) and are parsed defensively. */
export type FieldStatus = "observed" | "inferred" | "missing" | "confirmed";
export type PanelField = { field: string; status: FieldStatus; value?: string | string[]; basis?: string };
export type PanelState = { fields: PanelField[]; filled: number; total: number; essentialsDone: boolean; version: number; finalized: boolean; notice?: "suggestions_unavailable" };
export type BusinessClassChoice = "b2c" | "b2b" | "b2b2c";
export type ChipSend = { continue: true } | { action: "confirm_site" | "reject_site" | "skip" } | { action: "confirm_class"; class: BusinessClassChoice } | { edit: { field: "objective"; value: string } };
const CLASSES: readonly string[] = ["b2c", "b2b", "b2b2c"];
export type Chip = { id: string; label: string; send: ChipSend };
export type SiteStep = { label: string; state: "pending" | "done" };

const STATUSES: readonly string[] = ["observed", "inferred", "missing", "confirmed"];
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;

export function parsePanel(v: unknown): PanelState | null {
  if (!isObj(v) || !Array.isArray(v.fields)) return null;
  const fields: PanelField[] = [];
  for (const f of v.fields) {
    if (!isObj(f) || typeof f.field !== "string" || typeof f.status !== "string" || !STATUSES.includes(f.status)) continue;
    const value = typeof f.value === "string" ? f.value : Array.isArray(f.value) ? f.value.filter((x): x is string => typeof x === "string") : undefined;
    fields.push({ field: f.field, status: f.status as FieldStatus, value, ...(typeof f.basis === "string" ? { basis: f.basis } : {}) });
  }
  return { fields, filled: Number(v.filled) || 0, total: Number(v.total) || 6, essentialsDone: v.essentialsDone === true, version: Number(v.version) || 0, finalized: v.finalized === true, ...(v.notice === "suggestions_unavailable" ? { notice: "suggestions_unavailable" as const } : {}) };
}

/** Only the payloads the Guide's code ever issues. A chip can never carry free text or touch any other field. */
function parseSend(s: unknown): ChipSend | null {
  if (!isObj(s)) return null;
  const keys = Object.keys(s);
  if (keys.length === 2 && s.action === "confirm_class" && typeof s.class === "string" && CLASSES.includes(s.class)) return { action: "confirm_class", class: s.class as BusinessClassChoice };
  if (keys.length !== 1) return null;
  if (s.continue === true) return { continue: true };
  if (s.action === "confirm_site" || s.action === "reject_site" || s.action === "skip") return { action: s.action };
  if (isObj(s.edit) && s.edit.field === "objective" && typeof s.edit.value === "string" && s.edit.value.length <= 500) return { edit: { field: "objective", value: s.edit.value } };
  return null;
}

export function parseChips(v: unknown): Chip[] {
  if (!Array.isArray(v)) return [];
  const out: Chip[] = [];
  for (const c of v.slice(0, 8)) {
    if (!isObj(c) || typeof c.id !== "string" || typeof c.label !== "string") continue;
    const send = parseSend(c.send);
    if (send) out.push({ id: c.id.slice(0, 80), label: c.label.slice(0, 200), send });
  }
  return out;
}

export function parseHistory(v: unknown): { role: "user" | "assistant"; text: string }[] {
  if (!Array.isArray(v)) return [];
  const out: { role: "user" | "assistant"; text: string }[] = [];
  for (const m of v.slice(-20)) if (isObj(m) && (m.role === "user" || m.role === "assistant") && typeof m.text === "string") out.push({ role: m.role, text: m.text.slice(0, 4000) });
  return out;
}

/**
 * A turn the gateway refused with 403 consent_required. The chat transport throws an error carrying the status and the raw body;
 * this returns the terms version to accept ("" when the body named none), or null for any other failure.
 */
export function consentRequired(error: unknown): string | null {
  if (!isObj(error) || error.statusCode !== 403 || typeof error.responseBody !== "string") return null;
  let body: unknown;
  try { body = JSON.parse(error.responseBody); } catch { return null; }
  if (!isObj(body) || body.error !== "consent_required") return null;
  return typeof body.version === "string" && /^[\w.-]{1,40}$/.test(body.version) ? body.version : "";
}

export function parseSteps(v: unknown): SiteStep[] {
  if (!isObj(v) || !Array.isArray(v.steps)) return [];
  return v.steps.filter((s): s is SiteStep => isObj(s) && typeof s.label === "string" && (s.state === "done" || s.state === "pending"));
}
