import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  EVIDENCE_LABEL,
  EVIDENCE_TYPES,
  VERDICT_LABEL,
  VERDICTS,
  aiClaimLabels,
  evidenceType,
} from "@/lib/studio/claim-labels";
import { ClaimRowSchema, SAMPLE_CLAIMS } from "@/lib/studio/claims";

const agentsFile = (p: string): string => readFileSync(join(__dirname, "..", "agents", "src", p), "utf8");
const enumValues = (src: string, re: RegExp): string[] => {
  const m = src.match(re);
  if (!m) throw new Error("enum not found");
  return [...m[1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]);
};

describe("evidence type (every claim gets one)", () => {
  it("has exactly three types with plain labels", () => {
    expect(EVIDENCE_TYPES).toEqual(["observed", "inferred", "hypothesis"]);
    expect(EVIDENCE_LABEL).toEqual({ observed: "Observed", inferred: "Inferred", hypothesis: "Hypothesis" });
  });

  it("maps each ledger kind to its label", () => {
    expect(evidenceType({ kind: "observed", evidenceCount: 2 })).toBe("observed");
    expect(evidenceType({ kind: "inferred", evidenceCount: 3 })).toBe("inferred");
    expect(evidenceType({ kind: "hypothesised", evidenceCount: 1 })).toBe("hypothesis");
  });

  it("never labels a claim with no evidence as Observed or Inferred", () => {
    expect(evidenceType({ kind: "observed", evidenceCount: 0 })).toBe("hypothesis");
    expect(evidenceType({ kind: "inferred", evidenceCount: 0 })).toBe("hypothesis");
  });

  it("reads an unknown kind as the weakest type, never as Observed", () => {
    expect(evidenceType({ kind: "confirmed", evidenceCount: 5 })).toBe("hypothesis");
    expect(evidenceType({ kind: "", evidenceCount: 5 })).toBe("hypothesis");
  });

  it("covers every kind the agents ledger can store", () => {
    const kinds = enumValues(agentsFile("ledger/schema.ts"), /export const Kind = z\.enum\(\[([^\]]+)\]\)/);
    expect(kinds).toEqual(["observed", "inferred", "hypothesised"]);
    expect(kinds.map((kind) => evidenceType({ kind, evidenceCount: 1 }))).toEqual(["observed", "inferred", "hypothesis"]);
  });
});

describe("verdict (the AI claims check only)", () => {
  it("has exactly three verdicts with plain labels", () => {
    expect(VERDICTS).toEqual(["supported", "contradicted", "unverified"]);
    expect(VERDICT_LABEL).toEqual({ supported: "Supported", contradicted: "Contradicted", unverified: "Unverified" });
  });

  it("matches the labels the agents claims check returns", () => {
    const labels = enumValues(agentsFile("visibility/claims-check.ts"), /export type ClaimLabel = ((?:"[a-z]+"(?: \| )?)+);/);
    expect(labels).toEqual([...VERDICTS]);
  });

  it("is the same enum the Studio claims schema accepts", () => {
    const row = SAMPLE_CLAIMS.claims[0]!;
    for (const label of VERDICTS) expect(ClaimRowSchema.safeParse({ ...row, label }).success).toBe(true);
    expect(ClaimRowSchema.safeParse({ ...row, label: "inconclusive" }).success).toBe(false);
  });
});

describe("AI-claim rows carry both labels", () => {
  it("are Observed (a quote from a stored engine answer) with the check's verdict", () => {
    expect(aiClaimLabels({ label: "supported" })).toEqual({ evidence: "observed", verdict: "supported" });
    expect(aiClaimLabels({ label: "contradicted" })).toEqual({ evidence: "observed", verdict: "contradicted" });
    expect(aiClaimLabels({ label: "unverified" })).toEqual({ evidence: "observed", verdict: "unverified" });
  });
});
