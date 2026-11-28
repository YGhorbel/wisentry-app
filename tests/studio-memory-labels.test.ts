// H13: the Next mirror of the H12 memory schema and its fixed labels. The enum lists are read from the agents schema itself,
// so a new enum value in agents/src/studio/memory.ts fails here until it has a label and is mirrored.
import { describe, expect, it } from "vitest";
import type { z } from "zod";
import {
  BRIEF_CREATOR_LABEL, DecisionLogSchema, DECISION_SOURCE_LABEL, FEEDBACK_REASON_LABEL, INBOX_DECISION_LABEL, SECTION_LABEL, decisionText,
  type DecisionRow,
} from "@/lib/studio";
import { MemoryRowSchema, MEMORY_LIMIT } from "../agents/src/studio/memory";

type Obj = z.ZodObject<Record<string, z.ZodType>>;
const branch = (source: string): Obj => {
  const b = (MemoryRowSchema.options as unknown as Obj[]).find((o) => (o.shape.source as unknown as z.ZodLiteral<string>).value === source);
  if (!b) throw new Error(`no ${source} branch in the H12 schema`);
  return b;
};
const values = (t: z.ZodType): string[] => {
  const u = t as unknown as { options?: readonly string[]; unwrap?: () => z.ZodType };
  if (u.options) return [...u.options];
  if (u.unwrap) return values(u.unwrap());
  throw new Error("not an enum");
};

const H12 = {
  sources: (MemoryRowSchema.options as unknown as Obj[]).map((o) => (o.shape.source as unknown as z.ZodLiteral<string>).value),
  gates: values(branch("inbox").shape.gate!),
  statuses: values(branch("inbox").shape.status!),
  sections: values(branch("report_feedback").shape.sectionId!),
  values: values(branch("report_feedback").shape.value!),
  reasons: values(branch("report_feedback").shape.reason!),
  creators: values(branch("brief").shape.createdBy!),
};
const AT = "2026-11-18T09:00:00.000Z";
const INB = `inb_${"a".repeat(20)}`;
const RPT = `rpt_${"b".repeat(20)}`;

describe("memory labels (H13)", () => {
  it("reads non-empty enum lists from the H12 schema", () => {
    for (const [k, v] of Object.entries(H12)) expect(v.length, k).toBeGreaterThan(0);
    expect(H12.sources.sort()).toEqual(["brief", "inbox", "report_feedback"]);
  });

  it("has a fixed label for every source, gate and status pair, section, reason and Brief creator", () => {
    for (const s of H12.sources) expect(DECISION_SOURCE_LABEL[s as keyof typeof DECISION_SOURCE_LABEL], s).toMatch(/\S/);
    for (const g of H12.gates) for (const s of H12.statuses) {
      expect(INBOX_DECISION_LABEL[g as keyof typeof INBOX_DECISION_LABEL]?.[s as never], `${g}.${s}`).toMatch(/\S/);
    }
    for (const s of H12.sections) expect(SECTION_LABEL[s as keyof typeof SECTION_LABEL], s).toMatch(/\S/);
    for (const r of H12.reasons) expect(FEEDBACK_REASON_LABEL[r as keyof typeof FEEDBACK_REASON_LABEL], r).toMatch(/\S/);
    for (const c of H12.creators) expect(BRIEF_CREATOR_LABEL[c as keyof typeof BRIEF_CREATOR_LABEL], c).toMatch(/\S/);
  });

  it("labels carry no stray key: each map holds exactly the H12 values", () => {
    expect(Object.keys(DECISION_SOURCE_LABEL).sort()).toEqual([...H12.sources].sort());
    expect(Object.keys(INBOX_DECISION_LABEL).sort()).toEqual([...H12.gates].sort());
    for (const g of H12.gates) expect(Object.keys(INBOX_DECISION_LABEL[g as keyof typeof INBOX_DECISION_LABEL]).sort()).toEqual([...H12.statuses].sort());
    expect(Object.keys(SECTION_LABEL).sort()).toEqual([...H12.sections].sort());
    expect(Object.keys(FEEDBACK_REASON_LABEL).sort()).toEqual([...H12.reasons].sort());
    expect(Object.keys(BRIEF_CREATOR_LABEL).sort()).toEqual([...H12.creators].sort());
  });

  it("the Next schema accepts every enum combination the H12 schema accepts", () => {
    const all: DecisionRow[] = [
      ...H12.gates.flatMap((gate) => H12.statuses.map((status) => ({ source: "inbox", id: INB, at: AT, gate, status }) as DecisionRow)),
      ...H12.sections.flatMap((sectionId) => H12.values.flatMap((value) => [...H12.reasons, null].map((reason) => (
        { source: "report_feedback", id: "12", at: AT, reportId: RPT, sectionId, value, reason }) as DecisionRow))),
      ...H12.creators.map((createdBy) => ({ source: "brief", id: "7", at: AT, version: 2, createdBy }) as DecisionRow),
    ];
    for (const r of all) {
      expect(MemoryRowSchema.safeParse(r).success, JSON.stringify(r)).toBe(true);
      expect(DecisionLogSchema.safeParse({ rows: [r] }).success, JSON.stringify(r)).toBe(true);
    }
  });

  it("the Next schema is strict and capped at the H12 limit", () => {
    const ok = { source: "inbox", id: INB, at: AT, gate: "quote", status: "approved" };
    expect(DecisionLogSchema.safeParse({ rows: [ok] }).success).toBe(true);
    expect(DecisionLogSchema.safeParse({ rows: [{ ...ok, detail: { note: "x" } }] }).success).toBe(false);
    expect(DecisionLogSchema.safeParse({ rows: [{ ...ok, gate: "anything" }] }).success).toBe(false);
    expect(DecisionLogSchema.safeParse({ rows: [ok], next: "x" }).success).toBe(false);
    expect(DecisionLogSchema.safeParse({ rows: Array.from({ length: MEMORY_LIMIT }, () => ok) }).success).toBe(true);
    expect(DecisionLogSchema.safeParse({ rows: Array.from({ length: MEMORY_LIMIT + 1 }, () => ok) }).success).toBe(false);
  });

  it("builds the text from fixed labels only, never an id", () => {
    expect(decisionText({ source: "inbox", id: INB, at: AT, gate: "quote", status: "approved" }).label).toBe("Approved a quote");
    const fb = decisionText({ source: "report_feedback", id: "12", at: AT, reportId: RPT, sectionId: "audience", value: "down", reason: "unclear" });
    expect(fb.label).toBe("Marked a report section unclear");
    expect(fb.detail).toBe(`Section: ${SECTION_LABEL.audience}`);
    const up = decisionText({ source: "report_feedback", id: "12", at: AT, reportId: RPT, sectionId: "audience", value: "up", reason: null });
    expect(up.label).toBe("Marked a report section useful");
    const br = decisionText({ source: "brief", id: "7", at: AT, version: 3, createdBy: "user" });
    expect(br.label).toBe(BRIEF_CREATOR_LABEL.user);
    expect(br.detail).toBe("Brief version 3");
    for (const t of [fb, up, br]) expect(JSON.stringify(t)).not.toMatch(/inb_|rpt_|"12"|"7"/);
  });
});
