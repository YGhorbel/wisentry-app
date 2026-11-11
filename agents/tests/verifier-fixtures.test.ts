import { describe, expect, it } from "vitest";
import { runFixtures } from "../fixtures/claims/load";
import { loadFixtures } from "../fixtures/claims/load";
import type { Judge } from "../src/ledger/judge";
import { memoryLedgerStore } from "../src/ledger/store";
import claimsJson from "../fixtures/claims/claims.json";

/** Brick 4 exit check (04-build-order.md 3): supported pass, unsupported and invented-id claims are rejected, partial ones downgraded. */
const labels = new Map((claimsJson as Array<{ text: string; judgeLabel?: string; scriptedJudge?: string }>).map((c) => [c.text, c]));
const usage = { inputTokens: 1, outputTokens: 1 };
const scripted: Judge = async (claim, kept) => {
  const c = labels.get(claim.text);
  if (!c || c.scriptedJudge === "unavailable") return { kind: "unverified", cause: "error" };
  return { kind: "verdict", verdict: c.judgeLabel as "supported" | "partial" | "unsupported", reason: "scripted", model: "scripted/judge", usage: { ...usage, inputTokens: kept.length } };
};

describe("Verifier exit check on the fixture claims (scripted judge)", async () => {
  const store = memoryLedgerStore();
  const { rows } = await runFixtures(store, scripted, "test-ledger-fixtures-a", "test-ledger-fixtures-b");

  it("has 20 labelled claims covering every outcome", () => {
    expect(rows).toHaveLength(20);
    const by = (s: string) => rows.filter((r) => r.expected.status === s).length;
    expect({ verified: by("verified"), downgraded: by("downgraded"), rejected: by("rejected"), unverified: by("unverified"), invalid: by("invalid") }).toEqual({ verified: 4, downgraded: 5, rejected: 9, unverified: 1, invalid: 1 });
  });

  it.each(rows.map((r) => [r.name, r] as const))("%s lands on its expected outcome", (_n, r) => {
    expect(r.got.status).toBe(r.expected.status);
    expect([...r.got.reasons].sort()).toEqual([...r.expected.reasons].sort());
    if (r.expected.kind) expect(r.got.kind).toBe(r.expected.kind);
    if (r.expected.strength) expect(r.got.strength).toBe(r.expected.strength);
  });

  it("never asks the judge about a claim that failed the deterministic checks", () => {
    const decidedWithoutJudge = rows.filter((r) => ["unknown_evidence_id", "no_valid_evidence"].some((x) => r.expected.reasons.includes(x)) || r.expected.status === "invalid");
    expect(decidedWithoutJudge.length).toBe(7);
    for (const r of decidedWithoutJudge) expect(r.judgeReached, r.name).toBe(false);
  });

  it("every invented, other-project or malformed id claim is rejected or invalid, never accepted", () => {
    for (const n of ["c08-one-invented-id", "c09-other-projects-id", "c10-only-invented-id", "c11-malformed-id"]) {
      expect(["rejected", "invalid"]).toContain(rows.find((r) => r.name === n)!.got.status);
    }
  });

  it("only verified or downgraded claims are usable; the judge-down claim is excluded", () => {
    const usable = rows.filter((r) => ["verified", "downgraded"].includes(r.got.status));
    expect(usable).toHaveLength(9);
    expect(rows.find((r) => r.name === "c20-judge-down")!.got.status).toBe("unverified");
  });

  it("fixture ids are scoped: the other project's evidence is unknown to this one", async () => {
    const s2 = memoryLedgerStore();
    const { claims } = await loadFixtures(s2, "test-ledger-fixtures-a", "test-ledger-fixtures-b");
    const other = claims.find((c) => c.fixture.name === "c09-other-projects-id")!.input.evidenceIds[0];
    expect((await s2.knownIds("test-ledger-fixtures-a", [other])).size).toBe(0);
    expect((await s2.knownIds("test-ledger-fixtures-b", [other])).size).toBe(1);
  });
});
