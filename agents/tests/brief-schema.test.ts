import { describe, expect, it } from "vitest";
import { BriefSchema, ExtractionSchema, emptyBrief, missing } from "../src/brief/schema";

const base = () => emptyBrief({ projectId: "p1", sourceUrl: "https://example.com/", createdBy: "site" });

describe("Brief field invariants", () => {
  it("an empty Brief is all missing and valid", () => {
    expect(BriefSchema.safeParse(base()).success).toBe(true);
  });
  it("observed requires a non-empty quote", () => {
    const b = base();
    b.product = { status: "observed", value: "Acme", confidence: 0.9 };
    expect(BriefSchema.safeParse(b).success).toBe(false);
    b.product = { status: "observed", value: "Acme", confidence: 0.9, quote: "Acme is great" };
    expect(BriefSchema.safeParse(b).success).toBe(true);
  });
  it("missing has no value", () => {
    const b = base();
    b.problem = { status: "missing", value: "guess" } as never;
    expect(BriefSchema.safeParse(b).success).toBe(false);
  });
  it("observed, inferred and confirmed need a value", () => {
    const b = base();
    b.audience = { status: "inferred" } as never;
    expect(BriefSchema.safeParse(b).success).toBe(false);
  });
  it("list fields carry the same rules", () => {
    const b = base();
    b.keywords = { status: "observed", value: ["a"], quote: "a" };
    expect(BriefSchema.safeParse(b).success).toBe(true);
    b.keywords = { status: "observed", value: [], quote: "a" };
    expect(BriefSchema.safeParse(b).success).toBe(false);
  });
});

describe("ExtractionSchema (what the extraction agent may emit)", () => {
  const ok = { product: missing(), oneLiner: missing(), audience: missing(), problem: missing(), competitors: missing(), keywords: missing(), countries: missing() };
  it("accepts observed and missing", () => {
    expect(ExtractionSchema.safeParse(ok).success).toBe(true);
  });
  it("rejects confirmed and inferred from the model", () => {
    expect(ExtractionSchema.safeParse({ ...ok, product: { status: "confirmed", value: "x", quote: "x" } }).success).toBe(false);
    expect(ExtractionSchema.safeParse({ ...ok, product: { status: "inferred", value: "x", quote: "x" } }).success).toBe(false);
  });
});
