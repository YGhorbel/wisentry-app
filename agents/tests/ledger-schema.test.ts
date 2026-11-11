import { describe, expect, it } from "vitest";
import { ClaimInputSchema, ClaimSchema, EVIDENCE_ID_RE, EvidenceRecordSchema, SourceDocSchema, newEvidenceId, newSourceId } from "../src/ledger/schema";

const evId = newEvidenceId();
const base = { text: "Users complain the price is too high.", claimType: "objection", evidenceIds: [evId], strength: "moderate", kind: "observed" };

describe("ledger ids", () => {
  it("generates ids that match the pattern and are unique", () => {
    const ids = new Set(Array.from({ length: 200 }, newEvidenceId));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(EVIDENCE_ID_RE);
    expect(newSourceId()).toMatch(/^src_[a-z0-9]{20}$/);
  });
  it("the pattern rejects look-alikes", () => {
    for (const bad of ["evidence-7", "ev_short", "EV_" + "a".repeat(20), "ev_" + "A".repeat(20), "ev_" + "a".repeat(21), " ev_" + "a".repeat(20), "ev_" + "a".repeat(20) + "\n"]) {
      expect(EVIDENCE_ID_RE.test(bad)).toBe(false);
    }
  });
});

describe("ClaimInput", () => {
  it("accepts a valid claim", () => {
    expect(ClaimInputSchema.parse(base)).toMatchObject({ claimType: "objection", evidenceIds: [evId] });
  });
  it.each([
    ["malformed evidence id", { evidenceIds: ["evidence-7"] }],
    ["no evidence ids", { evidenceIds: [] }],
    ["too many evidence ids", { evidenceIds: Array.from({ length: 21 }, newEvidenceId) }],
    ["duplicate evidence ids", { evidenceIds: [evId, evId] }],
    ["text too long", { text: "x".repeat(601) }],
    ["empty text", { text: "  " }],
    ["unknown kind", { kind: "certain" }],
    ["unknown claim type", { claimType: "rumour" }],
    ["window that ends before it starts", { window: { from: "2026-02-01T00:00:00Z", to: "2026-01-01T00:00:00Z" } }],
  ])("rejects %s", (_n, patch) => {
    expect(ClaimInputSchema.safeParse({ ...base, ...patch }).success).toBe(false);
  });
});

describe("Claim (verified output)", () => {
  it("carries a status, caveats, reasons and an optional judge result", () => {
    const c = ClaimSchema.parse({ ...base, id: "clm_" + "a".repeat(20), status: "downgraded", caveats: ["2 of 3 sources"], reasons: ["below_threshold"], judge: { model: "m", verdict: "partial", reason: "r" } });
    expect(c.status).toBe("downgraded");
  });
  it("rejects an unknown status and an unknown rule", () => {
    expect(ClaimSchema.safeParse({ ...base, id: "clm_" + "a".repeat(20), status: "ok", caveats: [], reasons: [] }).success).toBe(false);
    expect(ClaimSchema.safeParse({ ...base, id: "clm_" + "a".repeat(20), status: "rejected", caveats: [], reasons: ["whatever"] }).success).toBe(false);
  });
});

describe("EvidenceRecord and SourceDoc", () => {
  it("requires a span with end after start and a confidence in 0..1", () => {
    const rec = { id: evId, projectId: "p", sourceId: newSourceId(), quote: "too expensive", spanStart: 4, spanEnd: 17, kind: "observed", confidence: 0.8, contentHash: "h" };
    expect(EvidenceRecordSchema.safeParse(rec).success).toBe(true);
    expect(EvidenceRecordSchema.safeParse({ ...rec, spanEnd: 4 }).success).toBe(false);
    expect(EvidenceRecordSchema.safeParse({ ...rec, confidence: 1.2 }).success).toBe(false);
  });
  it("validates a source document", () => {
    const src = { id: newSourceId(), projectId: "p", url: "https://example.com/t/1", sourceType: "post", fetchedAt: "2026-11-01T00:00:00Z", text: "hello", textHash: "h", threadKey: "t1" };
    expect(SourceDocSchema.safeParse(src).success).toBe(true);
    expect(SourceDocSchema.safeParse({ ...src, url: "not a url" }).success).toBe(false);
  });
});
