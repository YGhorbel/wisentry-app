import { describe, expect, it } from "vitest";
import type { Judge, JudgeResult } from "../src/ledger/judge";
import { judgeSentences } from "../src/report/sentence-judge";
import { gatherVerified } from "../src/report/gather";
import { newSentenceId, type SectionResult } from "../src/report/schema";
import { runReport } from "../src/report/run";
import { budget, NOW, quietFakes, reportWorld, scriptedWriter } from "./helpers/report-fakes";

const usage = { inputTokens: 5, outputTokens: 2 };
const verdict = (v: "supported" | "partial" | "unsupported"): JudgeResult => ({ kind: "verdict", verdict: v, reason: "r", model: "m", usage });
const byText = (map: Record<string, JudgeResult | "throw">): Judge => async (c) => { const r = map[c.text]; if (r === "throw") throw new Error("x"); return r ?? verdict("supported"); };

async function setup() {
  const w = await reportWorld();
  const g = await gatherVerified(w, "p1", [w.run]);
  const pool = [...g.sections.audience, ...g.sections.demand_objections];
  const sec = (texts: string[]): SectionResult => ({ sectionId: "audience", status: "ready", sentences: texts.map((t, i) => ({ id: newSentenceId(), text: t, claimIds: [i % 2 ? w.claims.seg2.id : w.claims.seg1.id] })), facts: [{ label: "verified claims", value: 2 }], gaps: [], dropped: {}, usage: { inputTokens: 0, outputTokens: 0 } });
  return { w, pool, sec };
}

describe("judgeSentences", () => {
  it("keeps only supported sentences and counts the rest by reason id", async () => {
    const { w, pool, sec } = await setup();
    const out = await judgeSentences({ judge: byText({ B: verdict("partial"), C: verdict("unsupported"), D: "throw" }), ledger: w.ledger, budget: budget() }, "p1", sec(["A", "B", "C", "D"]), pool);
    expect(out.sentences.map((s) => s.text)).toEqual(["A"]);
    expect(out.dropped).toEqual({ sentence_partial: 1, sentence_unsupported: 1, sentence_unchecked: 1 });
    expect(out.status).toBe("ready");
    expect(out.usage.inputTokens).toBeGreaterThan(0);
  });
  it("a section with no supported sentence becomes a named gap", async () => {
    const { w, pool, sec } = await setup();
    const out = await judgeSentences({ judge: byText({ A: verdict("unsupported") }), ledger: w.ledger, budget: budget() }, "p1", sec(["A"]), pool);
    expect(out).toMatchObject({ status: "gap", sentences: [], gaps: [{ reason: "insufficient_evidence" }] });
  });
  it("a refused budget fails closed: nothing ships unchecked", async () => {
    const { w, pool, sec } = await setup();
    const tight = (await import("../src/listener/budget")).createBudget({ ...(await import("../src/listener/budget")).DEFAULT_BUDGET, maxModelCalls: 0 });
    const out = await judgeSentences({ judge: byText({}), ledger: w.ledger, budget: tight }, "p1", sec(["A", "B"]), pool);
    expect(out.status).toBe("gap");
    expect(out.dropped).toEqual({ sentence_unchecked: 2 });
  });
  it("a sentence citing claims with no stored evidence is unchecked, and a gap/failed section is returned as is", async () => {
    const { w, pool, sec } = await setup();
    const s = sec(["A"]); s.sentences[0].claimIds = ["clm_zzzzzzzzzzzzzzzzzzzz"];
    expect((await judgeSentences({ judge: byText({}), ledger: w.ledger, budget: budget() }, "p1", s, pool)).dropped).toEqual({ sentence_unchecked: 1 });
    const failed = { ...sec([]), status: "failed" as const };
    expect(await judgeSentences({ judge: byText({}), ledger: w.ledger, budget: budget() }, "p1", failed, pool)).toBe(failed);
  });
});

describe("runReport with the sentence judge", () => {
  it("drops a sentence the judge refuses, in every written section including the executive", async () => {
    const w = await reportWorld();
    const writer = scriptedWriter((_ids, prompt) => /Section: audience/.test(prompt)
      ? [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }, { text: "Skin-sensitive shoppers want a gentle product.", claimIds: [w.claims.seg2.id] }]
      : /Section: executive/.test(prompt) ? [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }] : []);
    const sentenceJudge = byText({ "Skin-sensitive shoppers want a gentle product.": verdict("unsupported"), "Freelancers ask for a tool that splits invoices across 3 clients.": verdict("supported") });
    const r = await runReport({ reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer, sentenceJudge, ...quietFakes(), clock: () => NOW }, { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    const aud = r.sections.find((s) => s.sectionId === "audience")!;
    expect(aud.sentences.map((s) => s.claimIds[0])).toEqual([w.claims.seg1.id]);
    expect(aud.dropped).toEqual({ sentence_unsupported: 1 });
    expect(r.sections.find((s) => s.sectionId === "executive")?.status).toBe("ready");
    expect(r.counts["dropped.sentence_unsupported"]).toBe(1);
  });
});
