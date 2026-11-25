import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ABSTAIN_REASONS,
  ANSWER_CLAIM_STATUSES,
  CLAIM_KINDS,
  CLAIM_STRENGTHS,
  CLAIM_TYPES,
  ChatAnswerPartSchema,
  GAP_TOPIC_LABELS,
  GAP_TOPICS,
  MAX_ANSWER_GAPS,
  MAX_CLAIM_CHARS,
  MAX_EVIDENCE_PER_CLAIM,
  answerViewOf,
} from "@/lib/studio/chat-answer";
import {
  CLAIM_ID_RE,
  ClaimType,
  EVIDENCE_ID_RE,
  Kind,
  MAX_CLAIM_CHARS as LEDGER_MAX_CLAIM_CHARS,
  MAX_EVIDENCE_PER_CLAIM as LEDGER_MAX_EVIDENCE,
  Strength,
} from "../agents/src/ledger/schema";
import { goodPart } from "./studio-answer-fake";

// Founder chat step 5: the `data-answer` part as the browser accepts it. The agents half (`agents/src/answer/schema.ts`) owns the shape;
// this side mirrors it by hand and the drift checks below fail on any change to one side without the other.

const parse = (part: unknown) => ChatAnswerPartSchema.safeParse(part);

describe("ChatAnswerPartSchema (founder chat step 5)", () => {
  it("accepts a good part", () => {
    expect(parse(goodPart()).success).toBe(true);
  });

  it("refuses a 281-character quote and accepts 280", () => {
    const at = (n: number) => {
      const p = goodPart();
      p.data.evidence[0]!.quote = "q".repeat(n);
      return parse(p).success;
    };
    expect(at(280)).toBe(true);
    expect(at(281)).toBe(false);
  });

  it("refuses an extra key anywhere: caveats or judge text never cross the wire", () => {
    const withClaim = (extra: object) => {
      const p = goodPart();
      Object.assign(p.data.claims[0]!, extra);
      return parse(p).success;
    };
    expect(withClaim({ caveats: ["free text"] })).toBe(false);
    expect(withClaim({ judge: { model: "m", verdict: "supported", reason: "free text" } })).toBe(false);
    const gap = goodPart();
    Object.assign(gap.data.gaps[0]!, { reason: "free text" });
    expect(parse(gap).success).toBe(false);
    expect(parse({ ...goodPart(), extra: 1 }).success).toBe(false);
    expect(parse({ ...goodPart(), data: { ...goodPart().data, note: "x" } }).success).toBe(false);
  });

  it("refuses a rejected or unverified claim, an unknown gap topic and a bad evidence id", () => {
    for (const status of ["rejected", "unverified"]) {
      const p = goodPart();
      p.data.claims[0]!.status = status;
      expect(parse(p).success).toBe(false);
    }
    const topic = goodPart();
    topic.data.gaps[0]!.topicId = "pricing";
    expect(parse(topic).success).toBe(false);
    const id = goodPart();
    id.data.evidence[0]!.id = "ev_short";
    expect(parse(id).success).toBe(false);
  });

  it("refuses more gaps than the agents half allows", () => {
    const p = goodPart();
    p.data.gaps = Array.from({ length: MAX_ANSWER_GAPS + 1 }, () => ({ kind: "not_known_yet", topicId: "other" }));
    expect(parse(p).success).toBe(false);
  });

  it("names the view: answered, partial or abstained", () => {
    const d = goodPart().data;
    expect(answerViewOf({ ...d, gaps: [] })).toBe("answered");
    expect(answerViewOf(d)).toBe("partial");
    expect(answerViewOf({ ...d, claims: [] })).toBe("abstained");
    expect(answerViewOf({ ...d, gaps: [], abstained: "too_few_rows" })).toBe("abstained");
  });

  it("has fixed copy for every gap topic", () => {
    for (const t of GAP_TOPICS) expect(GAP_TOPIC_LABELS[t].length).toBeGreaterThan(0);
  });
});

describe("drift against the agents ledger schema", () => {
  it("claim types, kinds, strengths, id patterns and limits match", () => {
    expect([...CLAIM_TYPES]).toStrictEqual(ClaimType.options);
    expect([...CLAIM_KINDS]).toStrictEqual(Kind.options);
    expect([...CLAIM_STRENGTHS]).toStrictEqual(Strength.options);
    expect(MAX_CLAIM_CHARS).toBe(LEDGER_MAX_CLAIM_CHARS);
    expect(MAX_EVIDENCE_PER_CLAIM).toBe(LEDGER_MAX_EVIDENCE);
    expect([...GAP_TOPICS]).toStrictEqual([...ClaimType.options, "why", "revenue", "traffic", "other"]);
    const p = goodPart();
    expect(EVIDENCE_ID_RE.test(p.data.evidence[0]!.id)).toBe(true);
    expect(CLAIM_ID_RE.test(p.data.claims[0]!.id)).toBe(true);
  });

  // Runs once the agents half (feat/fc5-answer-agents) is merged; skipped until `agents/src/answer/schema.ts` exists.
  const answerSchema = resolve(process.cwd(), "agents/src/answer/schema.ts");
  it.runIf(existsSync(answerSchema))("gap topics, abstain reasons and limits match agents/src/answer/schema.ts", async () => {
    const mod = (await import(/* @vite-ignore */ answerSchema)) as {
      GAP_TOPICS: readonly string[];
      AbstainReason: { options: string[] };
      MAX_ANSWER_GAPS: number;
    };
    expect([...GAP_TOPICS]).toStrictEqual([...mod.GAP_TOPICS]);
    expect([...ABSTAIN_REASONS]).toStrictEqual(mod.AbstainReason.options);
    expect(MAX_ANSWER_GAPS).toBe(mod.MAX_ANSWER_GAPS);
    expect([...ANSWER_CLAIM_STATUSES]).toStrictEqual(["verified", "downgraded"]);
  });
});
