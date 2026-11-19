import { describe, expect, expectTypeOf, it } from "vitest";
import { SAMPLE_COMPETITORS, type CompetitorDossier } from "@/lib/dashboard/report";

describe("competitor dossier contract", () => {
  it("SAMPLE_COMPETITORS satisfies CompetitorDossier and is labelled sample", () => {
    expectTypeOf(SAMPLE_COMPETITORS.competitors).toEqualTypeOf<CompetitorDossier[]>();
    expect(SAMPLE_COMPETITORS.sample).toBe(true);
    expect(SAMPLE_COMPETITORS.competitors.length).toBeGreaterThan(0);
    for (const c of SAMPLE_COMPETITORS.competitors) expect(c.competitor).toContain("[SAMPLE]");
  });
  it("keeps the optional join fields optional", () => {
    const bare: CompetitorDossier = { competitor: "x", key: "x", claims: [], evidenceQuotes: 0 };
    expect(bare.entityId).toBeUndefined();
  });
});
