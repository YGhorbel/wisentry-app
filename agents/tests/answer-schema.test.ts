import { describe, expect, it } from "vitest";
import { AnswerGapSchema, ChatAnswerSchema, ChatDraftSchema, GAP_TOPICS, GapTopic } from "../src/answer/schema";
import { ClaimType } from "../src/ledger/schema";

const claim = (status: string) => ({
  id: "clm_" + "a".repeat(20), text: "People ask for a cheaper plan", claimType: "demand", evidenceIds: ["ev_" + "b".repeat(20)],
  strength: "moderate", kind: "observed", status, caveats: [], reasons: [],
});
const answer = (over: Record<string, unknown> = {}) => ({
  claims: [claim("verified")], gaps: [{ kind: "not_known_yet", topicId: "revenue" }], coverage: { drafted: 2, kept: 1, dropped: 1, ratio: 0.5 }, ...over,
});

describe("GapTopic", () => {
  it("is every claim type plus why, revenue, traffic and other, exported for step 7", () => {
    expect(GapTopic.options).toEqual([...ClaimType.options, "why", "revenue", "traffic", "other"]);
    expect(GAP_TOPICS).toEqual(GapTopic.options);
  });
});

describe("ChatAnswerSchema", () => {
  it("accepts verified and downgraded claims with topic gaps", () => {
    expect(ChatAnswerSchema.safeParse(answer({ claims: [claim("verified"), claim("downgraded")] })).success).toBe(true);
  });
  it.each(["rejected", "unverified"])("refuses a %s claim", (s) => {
    expect(ChatAnswerSchema.safeParse(answer({ claims: [claim(s)] })).success).toBe(false);
  });
  it("refuses an extra key", () => {
    expect(ChatAnswerSchema.safeParse(answer({ note: "x" })).success).toBe(false);
    expect(ChatAnswerSchema.safeParse(answer({ coverage: { drafted: 1, kept: 1, dropped: 0, ratio: 1, extra: 1 } })).success).toBe(false);
  });
  it("refuses a free-text gap", () => {
    expect(ChatAnswerSchema.safeParse(answer({ gaps: [{ kind: "not_known_yet", topicId: "the judge said no" }] })).success).toBe(false);
    expect(ChatAnswerSchema.safeParse(answer({ gaps: [{ kind: "not_known_yet", topicId: "why", reason: "judge_unsupported" }] })).success).toBe(false);
    expect(AnswerGapSchema.safeParse({ kind: "other", topicId: "why" }).success).toBe(false);
  });
  it("accepts an abstain reason only from the enum, and a ratio only in 0..1", () => {
    expect(ChatAnswerSchema.safeParse(answer({ claims: [], abstained: "too_few_rows" })).success).toBe(true);
    expect(ChatAnswerSchema.safeParse(answer({ abstained: "felt unsure" })).success).toBe(false);
    expect(ChatAnswerSchema.safeParse(answer({ coverage: { drafted: 1, kept: 2, dropped: 0, ratio: 2 } })).success).toBe(false);
  });
  it("caps claims and gaps at 12", () => {
    expect(ChatAnswerSchema.safeParse(answer({ claims: Array.from({ length: 13 }, () => claim("verified")) })).success).toBe(false);
    expect(ChatAnswerSchema.safeParse(answer({ gaps: Array.from({ length: 13 }, () => ({ kind: "not_known_yet", topicId: "why" })) })).success).toBe(false);
  });
});

describe("ChatDraftSchema", () => {
  const draft = { text: "x", claimType: "demand", evidenceIds: ["ev_1"], strength: "weak", kind: "inferred" };
  it("is the insight answer plus at most 6 topic-id gaps", () => {
    expect(ChatDraftSchema.safeParse({ claims: [draft], gaps: [{ topicId: "traffic" }] }).success).toBe(true);
    expect(ChatDraftSchema.safeParse({ claims: [], gaps: Array.from({ length: 7 }, () => ({ topicId: "why" })) }).success).toBe(false);
    expect(ChatDraftSchema.safeParse({ claims: [], gaps: [{ topicId: "why", why: "because" }] }).success).toBe(false);
    expect(ChatDraftSchema.safeParse({ claims: [], gaps: [], extra: 1 }).success).toBe(false);
  });
});
