import type { Brief } from "../brief/schema";
import { EVIDENCE_ID_RE } from "../ledger/schema";

/**
 * Shared prompt pieces for the insight agents. Stored text is DATA: it is normalised, stripped of control characters, and any literal
 * tag that could open or close one of our blocks is broken before it is placed inside a block (NFKC first, so full-width look-alikes
 * cannot turn back into real tags later).
 */
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f​-‏⁠-⁤﻿\u{e0000}-\u{e007f}]/gu;
const TAGS = /<\/?\s*(quote|theme|brief|evidence|claim|post)\b/gi;

export const defang = (s: string): string => s.normalize("NFKC").replace(CONTROL, "").replace(/\s+/g, " ").trim().replace(TAGS, "[tag");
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
