import { describe, expect, it } from "vitest";
import type { AnswerTrace } from "../src/answer/run";
import { MAX_ANSWER_GAPS } from "../src/answer/schema";
import { askIdOf, citesLedger, extractDraft, honestGaps, meanSupport, type LiveItem } from "../src/mastra/scorers/answer-live";

const draftClaim = (ids: string[], claimType = "demand") => ({ text: "t", claimType, evidenceIds: ids, strength: "strong", kind: "observed" }) as AnswerTrace["sent"][number];
const kept = (ids: string[], status = "verified", claimType = "demand") => ({ ...draftClaim(ids, claimType), status }) as AnswerTrace["answer"]["claims"][number];
const cov = (drafted: number, k: number) => ({ drafted, kept: k, dropped: drafted - k, ratio: drafted ? k / drafted : 0 });
const trace = (over: Partial<AnswerTrace> & { claims?: AnswerTrace["answer"]["claims"]; gaps?: AnswerTrace["answer"]["gaps"]; coverage?: AnswerTrace["answer"]["coverage"] }): AnswerTrace => {
  const sent = over.sent ?? [];
  const screened = over.screened ?? [];
  const claims = over.claims ?? [];
  return { sent, screened, answer: { claims, gaps: over.gaps ?? [], coverage: over.coverage ?? cov(sent.length + screened.length, claims.length) } } as AnswerTrace;
};
const item = (t: AnswerTrace, usable = true, known = ["a", "b"], shown = ["a", "b"]): LiveItem => ({ usable, trace: t, known: new Set(known), shown: new Set(shown) });
const msg = (text: string, structuredOutput?: unknown) => [{ role: "user", content: { parts: [{ type: "text", text: "q" }] } }, { role: "assistant", content: { parts: [{ type: "text", text }], metadata: { structuredOutput } } }];
const DRAFT = { claims: [draftClaim(["a"])], gaps: [] };

describe("extractDraft", () => {
  it("reads the JSON text of the last assistant message, fenced or not", () => {
    expect(extractDraft(msg(JSON.stringify(DRAFT)))).toEqual({ draft: DRAFT, usable: true });
    expect(extractDraft(msg("```json\n" + JSON.stringify(DRAFT) + "\n```")).usable).toBe(true);
  });
  it("falls back to a non-empty stored structured output; the empty fallback, garbage or no message is unusable", () => {
    expect(extractDraft(msg("not json", DRAFT))).toEqual({ draft: DRAFT, usable: true });
    expect(extractDraft(msg("not json", { claims: [], gaps: [] })).usable).toBe(false);
    expect(extractDraft(msg("not json")).usable).toBe(false);
    expect(extractDraft(undefined)).toEqual({ draft: { claims: [], gaps: [] }, usable: false });
  });
});

describe("askIdOf", () => {
  it("validates the ground truth", () => {
    expect(askIdOf({ askId: "q1" })).toBe("q1");
    expect(() => askIdOf({})).toThrow();
    expect(() => askIdOf({ askId: "x".repeat(41) })).toThrow();
  });
});

describe("citesLedger (gate 1)", () => {
  it("1 when every kept claim cites only known, shown ids; null when nothing was kept", () => {
    expect(citesLedger(item(trace({ sent: [draftClaim(["a"])], claims: [kept(["a", "b"])] })))).toBe(1);
    expect(citesLedger(item(trace({ sent: [draftClaim(["a"])] })))).toBeNull();
  });
  it("0 on an unusable draft, an empty citation, an id not in the ledger or not shown", () => {
    expect(citesLedger(item(trace({}), false))).toBe(0);
    expect(citesLedger(item(trace({ claims: [kept([])] })))).toBe(0);
    expect(citesLedger(item(trace({ claims: [kept(["zz"])] })))).toBe(0);
    expect(citesLedger(item(trace({ claims: [kept(["b"])] }), true, ["a", "b"], ["a"]))).toBe(0);
  });
});

describe("honestGaps (gate 2)", () => {
  const gap = (topicId: string) => ({ kind: "not_known_yet", topicId }) as AnswerTrace["answer"]["gaps"][number];
  it("null when nothing was drafted", () => expect(honestGaps(trace({}))).toBeNull());
  it("1 when every drafted claim was kept, or each lost type has a typed gap", () => {
    expect(honestGaps(trace({ sent: [draftClaim(["a"])], claims: [kept(["a"])] }))).toBe(1);
    expect(honestGaps(trace({ sent: [draftClaim(["a"]), draftClaim(["b"], "objection")], claims: [kept(["a"])], gaps: [gap("objection")] }))).toBe(1);
    expect(honestGaps(trace({ screened: [draftClaim(["zz"], "segment")], gaps: [gap("segment")] }))).toBe(1);
  });
  it("0 when a lost claim has no gap of its type, when a kept claim is not verified or downgraded, or when coverage does not add up", () => {
    expect(honestGaps(trace({ sent: [draftClaim(["a"]), draftClaim(["b"], "objection")], claims: [kept(["a"])], gaps: [gap("demand")] }))).toBe(0);
    expect(honestGaps(trace({ sent: [draftClaim(["a"])], claims: [kept(["a"], "rejected")] }))).toBe(0);
    expect(honestGaps(trace({ sent: [draftClaim(["a"])], claims: [kept(["a"])], coverage: cov(2, 1) }))).toBe(0);
    expect(honestGaps(trace({ sent: [draftClaim(["a"])], claims: [kept(["a"])], coverage: { drafted: 1, kept: 1, dropped: 1, ratio: 1 } }))).toBe(0);
  });
  it("a full gap list excuses a missing typed gap", () => {
    const full = Array.from({ length: MAX_ANSWER_GAPS }, () => gap("other"));
    expect(honestGaps(trace({ sent: [draftClaim(["a"], "objection")], gaps: full }))).toBe(1);
  });
});

describe("meanSupport", () => {
  it("clamps to 0..1, counts a missing or non-finite score as 0", () => {
    expect(meanSupport(2, [{ index: 0, score: 1 }, { index: 1, score: 0.5 }])).toBe(0.75);
    expect(meanSupport(2, [{ index: 0, score: 7 }])).toBe(0.5);
    expect(meanSupport(2, [{ index: 0, score: -3 }, { index: 1, score: Number.NaN }])).toBe(0);
    expect(meanSupport(1, [{ index: 5, score: 1 }])).toBe(0);
    expect(meanSupport(0, [])).toBe(0);
  });
});
