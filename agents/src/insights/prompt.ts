import type { Brief } from "../brief/schema";
import { EVIDENCE_ID_RE } from "../ledger/schema";

/**
 * Shared prompt pieces for the insight agents. Stored text is DATA: it is normalised, stripped of control characters, and any literal
 * tag that could open or close one of our blocks is broken before it is placed inside a block (NFKC first, so full-width look-alikes
 * cannot turn back into real tags later).
 */
const INVISIBLE = /[\p{Cf}\p{Default_Ignorable_Code_Point}\p{Cc}]/gu;

/**
 * Whitespace is collapsed first (tabs and newlines are control characters), then everything that renders as nothing is removed, then every angle
 * bracket is replaced, so no tag can be formed whatever the spelling (`< /quote>`, zero-width splits). An id-like `ev_` in stored text is rewritten
 * so that a quote echoed by a model is never mistaken for a citation by the evidence-id guard.
 */
export const defang = (s: string): string =>
  s.normalize("NFKC").replace(/\s+/g, " ").replace(INVISIBLE, "").replace(/[<>]/g, (c) => (c === "<" ? "‹" : "›")).replace(/\bev_/gi, "ev-").trim();
export const clip = (s: string, max: number): string => (s.length > max ? s.slice(0, max) : s);

/** One stored evidence row as a block. The id must be a ledger id (it is placed in an attribute). */
export function quoteBlock(e: { id: string; quote: string }, max = 280): string {
  if (!EVIDENCE_ID_RE.test(e.id)) throw new Error("quote block needs a ledger evidence id");
  return `<quote id="${e.id}">\n${clip(defang(e.quote), max)}\n</quote>`;
}

const TEXT_FIELDS = ["product", "oneLiner", "audience", "problem"] as const;
const LIST_FIELDS = ["competitors", "keywords", "countries", "languages"] as const;

/** The parts of the Brief an insight agent may see: filled fields only, each with its status, each clipped. */
export function briefBlock(brief: Brief): string {
  const lines: string[] = [];
  for (const f of TEXT_FIELDS) {
    const x = brief[f];
    if (x.status !== "missing" && typeof x.value === "string") lines.push(`${f} [${x.status}]: ${clip(defang(x.value), 200)}`);
  }
  for (const f of LIST_FIELDS) {
    const x = brief[f];
    if (x.status !== "missing" && Array.isArray(x.value) && x.value.length) lines.push(`${f} [${x.status}]: ${x.value.slice(0, 10).map((v) => clip(defang(v), 60)).join("; ")}`);
  }
  return `<brief>\n${lines.join("\n")}\n</brief>`;
}
