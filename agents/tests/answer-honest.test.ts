import { describe, expect, it } from "vitest";
import { abstainAnswer, honestAnswer } from "../src/answer/honest";
import { ChatAnswerSchema, type ChatDraft } from "../src/answer/schema";
import type { DraftClaim } from "../src/insights/schema";
import type { Claim, ClaimStatus, ClaimType } from "../src/ledger/schema";
import type { VerifyOutput } from "../src/ledger/verify";

const EV = "ev_" + "c".repeat(20);
const dc = (claimType: ClaimType, text = `${claimType} claim`): DraftClaim => ({ text, claimType, evidenceIds: [EV], strength: "moderate", kind: "observed" });
let n = 0;
const vc = (d: DraftClaim, status: ClaimStatus, extra: Partial<Claim> = {}): Claim => ({
  ...d, evidenceIds: [EV], id: `clm_${String(++n).padStart(20, "0")}`, status, caveats: [], reasons: [], ...extra,
});
const out = (claims: Claim[], gaps: VerifyOutput["gaps"] = []): VerifyOutput => ({
  claims, gaps, counts: { verified: 0, downgraded: 0, rejected: 0, unverified: 0, invalid: 0 }, usage: { inputTokens: 0, outputTokens: 0 },
});

describe("honestAnswer", () => {
  it("keeps verified and downgraded claims; rejected and unverified ones become topic gaps", () => {
    const d: ChatDraft = { claims: [dc("demand"), dc("objection"), dc("competitor"), dc("segment")], gaps: [] };
    const v = out([vc(d.claims[0], "verified"), vc(d.claims[1], "downgraded"), vc(d.claims[2], "rejected"), vc(d.claims[3], "unverified")]);
    const a = honestAnswer(d, v);
    expect(a.claims.map((c) => c.status)).toEqual(["verified", "downgraded"]);
    expect(a.gaps).toEqual([{ kind: "not_known_yet", topicId: "competitor" }, { kind: "not_known_yet", topicId: "segment" }]);
    expect(a.coverage).toEqual({ drafted: 4, kept: 2, dropped: 2, ratio: 0.5 });
    expect(ChatAnswerSchema.parse(a)).toEqual(a);
  });

  it("never carries a Verifier gap reason or a rejected claim's text", () => {
    const d: ChatDraft = { claims: [dc("demand", "SECRET-REJECTED-TEXT"), dc("fact")], gaps: [] };
    const v = out(
      [vc(d.claims[0], "rejected", { reasons: ["judge_unsupported"], judge: { model: "judge/test", verdict: "unsupported", reason: "JUDGE-FREE-TEXT" } })],
      [{ claimId: "clm_x", reason: "judge_unsupported" }, { index: 1, reason: "invalid_claim" }, { reason: "VERIFIER-PROSE-REASON" }],
    );
    const s = JSON.stringify(honestAnswer(d, v));
    for (const bad of ["judge_unsupported", "invalid_claim", "VERIFIER-PROSE-REASON", "JUDGE-FREE-TEXT", "SECRET-REJECTED-TEXT"]) expect(s).not.toContain(bad);
  });

  it("maps an invalid claim to its draft claim type by index", () => {
    const d: ChatDraft = { claims: [dc("demand"), dc("fact")], gaps: [] };
    const a = honestAnswer(d, out([vc(d.claims[0], "verified")], [{ index: 1, reason: "invalid_claim" }]));
    expect(a.gaps).toEqual([{ kind: "not_known_yet", topicId: "fact" }]);
    expect(a.coverage).toEqual({ drafted: 2, kept: 1, dropped: 1, ratio: 0.5 });
  });

  it("counts screened claims as drafted and dropped, adds the draft's own gaps, and dedupes topics", () => {
    const d: ChatDraft = { claims: [dc("demand")], gaps: [{ topicId: "revenue" }, { topicId: "traffic" }, { topicId: "revenue" }] };
    const a = honestAnswer(d, out([vc(d.claims[0], "verified")]), undefined, [dc("objection"), dc("objection")]);
    expect(a.gaps.map((g) => g.topicId)).toEqual(["objection", "revenue", "traffic"]);
    expect(a.coverage).toEqual({ drafted: 3, kept: 1, dropped: 2, ratio: 1 / 3 });
  });

  it("applies topicOf to claim types", () => {
    const d: ChatDraft = { claims: [dc("fact")], gaps: [] };
    const a = honestAnswer(d, out([vc(d.claims[0], "rejected")]), () => "why");
    expect(a.gaps).toEqual([{ kind: "not_known_yet", topicId: "why" }]);
  });

  it("gives ratio 0 and an other gap when nothing was drafted", () => {
    const a = honestAnswer({ claims: [], gaps: [] }, out([]));
    expect(a.coverage).toEqual({ drafted: 0, kept: 0, dropped: 0, ratio: 0 });
    expect(a.gaps).toEqual([{ kind: "not_known_yet", topicId: "other" }]);
    expect(ChatAnswerSchema.safeParse(a).success).toBe(true);
  });
});

describe("abstainAnswer", () => {
  it("has no claims, zero coverage, the reason, and the topics as gaps", () => {
    const a = abstainAnswer("too_few_rows", ["why", "revenue", "why"]);
    expect(a).toEqual({ claims: [], gaps: [{ kind: "not_known_yet", topicId: "why" }, { kind: "not_known_yet", topicId: "revenue" }], abstained: "too_few_rows", coverage: { drafted: 0, kept: 0, dropped: 0, ratio: 0 } });
    expect(ChatAnswerSchema.parse(a)).toEqual(a);
  });
  it("falls back to an other gap with no topics", () => {
    expect(abstainAnswer("no_embedder", []).gaps).toEqual([{ kind: "not_known_yet", topicId: "other" }]);
  });
});
