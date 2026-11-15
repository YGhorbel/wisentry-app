import { describe, expect, it } from "vitest";
import type { Judge, JudgeResult } from "../src/ledger/judge";
import { writeExperiments, experimentPrompt, EXPERIMENT_INSTRUCTIONS, FORBIDDEN_WORDS, type ExperimentOutcome, type ExperimentWriter } from "../src/report/experiments";
import type { ExperimentDraft } from "../src/report/experiments-schema";
import { gatherVerified } from "../src/report/gather";
import { runReport } from "../src/report/run";
import { budget, NOW, quietFakes, reportWorld, scriptedWriter } from "./helpers/report-fakes";

const usage = { inputTokens: 5, outputTokens: 2 };
const verdict = (v: "supported" | "partial" | "unsupported"): JudgeResult => ({ kind: "verdict", verdict: v, reason: "r", model: "m", usage });
const okJudge: Judge = async () => verdict("supported");
const ok = (drafts: ExperimentDraft[]): ExperimentWriter => async () => ({ kind: "ok", drafts, usage: { inputTokens: 10, outputTokens: 4 } });

async function setup() {
  const w = await reportWorld();
  const g = await gatherVerified(w, "p1", [w.run]);
  const shipped = [...g.sections.audience, ...g.sections.demand_objections];
  const d = (over: Partial<ExperimentDraft> = {}): ExperimentDraft => ({
    change: "Show a split-invoice example on the landing page",
    basis: { text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] },
    audienceClaimId: w.claims.seg1.id, channel: "landing_page", metric: "signup_rate", ...over,
  });
  const three = [
    d(),
    d({ channel: "email", metric: "reply_rate", change: "Send a short note that shows an invoice being split" }),
    d({ channel: "content", metric: "signup_rate", change: "Publish a gentle skin guide", basis: { text: "Skin-sensitive shoppers want a gentle product.", claimIds: [w.claims.seg2.id] }, audienceClaimId: w.claims.seg2.id }),
  ];
  return { w, shipped, d, three };
}
const deps = (w: Awaited<ReturnType<typeof setup>>["w"], writer: ExperimentWriter, judge: Judge | undefined = okJudge) => ({ writer, judge, ledger: w.ledger, budget: budget() });

describe("writeExperiments", () => {
  it("three good experiments make a ready section with no gap and code-made rules", async () => {
    const { w, shipped, three } = await setup();
    const s = await writeExperiments(deps(w, ok(three)), "p1", shipped);
    expect(s).toMatchObject({ sectionId: "experiments", status: "ready", sentences: [], gaps: [], facts: [{ label: "experiments", value: 3 }] });
    expect(s.experiments).toHaveLength(3);
    expect(s.experiments!.every((e) => e.decisionRule.source === "default" && e.claimIds.length >= 1)).toBe(true);
    expect(s.usage.inputTokens).toBeGreaterThan(10); // the writer plus the basis judge calls
  });
  it("one or two experiments are ready with the named gap fewer_experiments; none is a gap", async () => {
    const { w, shipped, three } = await setup();
    const two = await writeExperiments(deps(w, ok(three.slice(0, 2))), "p1", shipped);
    expect(two).toMatchObject({ status: "ready", gaps: [{ reason: "fewer_experiments" }] });
    expect(two.experiments).toHaveLength(2);
    const none = await writeExperiments(deps(w, ok([])), "p1", shipped);
    expect(none).toMatchObject({ status: "gap", gaps: [{ reason: "insufficient_evidence" }] });
    expect(none.experiments).toBeUndefined();
  });
  it("drops by reason id: check failures, duplicates and bases the judge does not fully support", async () => {
    const { w, shipped, d, three } = await setup();
    const bad = d({ channel: "billboard" }), dup = d({ metric: "click_through_rate" }), digit = d({ channel: "email", metric: "reply_rate", change: "Send 3 notes" });
    const judge: Judge = async (c) => verdict(c.text.startsWith("Skin") ? "partial" : "supported");
    const s = await writeExperiments(deps(w, ok([bad, three[0], dup, digit, three[2]]), judge), "p1", shipped);
    expect(s.dropped).toEqual({ experiment_shape: 1, experiment_duplicate: 1, experiment_change_number: 1, sentence_partial: 1 });
    expect(s.experiments).toHaveLength(1);
    expect(s.gaps).toEqual([{ reason: "fewer_experiments" }]);
  });
  it("a judge that cannot answer fails closed, and no judge means the basis is not re-read", async () => {
    const { w, shipped, three } = await setup();
    const boom: Judge = async () => { throw new Error("x"); };
    expect((await writeExperiments(deps(w, ok(three), boom), "p1", shipped)).dropped).toEqual({ sentence_unchecked: 3 });
    expect((await writeExperiments(deps(w, ok(three), undefined), "p1", shipped)).experiments).toHaveLength(3);
  });
  it("stops judging once three are kept", async () => {
    const { w, shipped, d, three } = await setup();
    let calls = 0;
    const judge: Judge = async () => { calls++; return verdict("supported"); };
    const s = await writeExperiments(deps(w, ok([...three, d({ channel: "social_ad", metric: "click_through_rate" })]), judge), "p1", shipped);
    expect(s.experiments).toHaveLength(3);
    expect(calls).toBe(3);
  });
  it.each(["guard_blocked", "answer_fallback", "answer_error", "budget"] as const)("a %s writer outcome makes the section failed, named by reason", async (kind) => {
    const { w, shipped } = await setup();
    const writer: ExperimentWriter = async () => ({ kind, usage: { inputTokens: 1, outputTokens: 1 } } as ExperimentOutcome);
    const s = await writeExperiments(deps(w, writer), "p1", shipped);
    expect(s.status).toBe("failed");
    expect(s.gaps.map((g) => g.reason)).toEqual(["section_failed", kind]);
  });
  it("a writer that throws fails only this section and logs a name, not text", async () => {
    const { w, shipped } = await setup();
    const warns: string[] = [];
    const orig = console.warn; console.warn = (m: string) => { warns.push(String(m)); };
    try { const s = await writeExperiments(deps(w, async () => { throw new Error("secret invoice text"); }), "p1", shipped); expect(s.status).toBe("failed"); } finally { console.warn = orig; }
    expect(warns.join("")).not.toContain("secret");
  });
  it("without a shipped segment claim the writer is not called and the section is a gap", async () => {
    const { w, shipped } = await setup();
    let called = false;
    const onlyObjections = shipped.filter((c) => c.claimType !== "segment");
    const s = await writeExperiments(deps(w, async () => { called = true; return { kind: "ok", drafts: [], usage } as ExperimentOutcome; }), "p1", onlyObjections);
    expect(called).toBe(false);
    expect(s).toMatchObject({ status: "gap", gaps: [{ reason: "insufficient_evidence" }] });
  });
  it("the prompt holds only the claims it is given, defanged", async () => {
    const { w, shipped } = await setup();
    const p = experimentPrompt(shipped.filter((c) => c.claimId === w.claims.seg1.id));
    expect(p).toContain(w.claims.seg1.id);
    expect(p).not.toContain(w.claims.obj2.id);
  });
});

describe("the writer's instructions", () => {
  it("name every word the check forbids in a change, so the prompt and the rule agree", () => {
    expect(FORBIDDEN_WORDS).toEqual(expect.arrayContaining(["never", "only", "most", "no one", "more often"]));
    for (const w of FORBIDDEN_WORDS) expect(EXPERIMENT_INSTRUCTIONS).toContain(w);
    expect(EXPERIMENT_INSTRUCTIONS).toContain("no digits");
  });
});

describe("runReport with experiments", () => {
  const writer = (w: Awaited<ReturnType<typeof setup>>["w"]) => scriptedWriter((_ids, prompt) => {
    if (/Section: audience/.test(prompt)) return [{ text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [w.claims.seg1.id] }];
    if (/Section: demand/.test(prompt)) return [{ text: "Reviewers complain that Halo stings sensitive skin.", claimIds: [w.claims.obj1.id] }];
    return [];
  });
  const mk = async (experimentWriter?: ExperimentWriter) => {
    const { w, d } = await setup();
    const ew = experimentWriter ?? ok([d()]);
    return { w, d, deps: { reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer: writer(w), sentenceJudge: okJudge, experimentWriter: ew, ...quietFakes(), clock: () => NOW } };
  };
  it("saves the experiments section from shipped claims only, and the report finishes done", async () => {
    const { w, d, deps: dd } = await mk();
    const seen: string[] = [];
    const r = await runReport(dd, { projectId: "p1", insightRunIds: [w.run], budget: budget(), onSection: (s) => seen.push(s.sectionId) });
    expect(r.status).toBe("done");
    expect(seen[0]).toBe("geography"); expect(seen).toContain("experiments");
    const ex = r.sections.find((s) => s.sectionId === "experiments")!;
    expect(ex).toMatchObject({ status: "ready", gaps: [{ reason: "fewer_experiments" }] });
    expect(ex.experiments![0].claimIds).toContain(w.claims.seg1.id);
    expect(r.gaps.map((g) => g.reason)).toContain("fewer_experiments");
    expect(d()).toBeTruthy();
  });
  it("a draft that cites a claim that did not ship is dropped", async () => {
    const { w, d } = await setup();
    const dd = { reports: w.reports, insights: w.insights, ledger: w.ledger, briefs: w.briefs, writer: writer(w), sentenceJudge: okJudge, ...quietFakes(), clock: () => NOW,
      experimentWriter: ok([d({ audienceClaimId: w.claims.seg2.id, basis: { text: "Skin-sensitive shoppers want a gentle product.", claimIds: [w.claims.seg2.id] } })]) };
    const r = await runReport(dd, { projectId: "p1", insightRunIds: [w.run], budget: budget() }); // seg2 never shipped in a sentence
    const ex = r.sections.find((s) => s.sectionId === "experiments")!;
    expect(ex.status).toBe("gap"); expect(ex.dropped).toEqual({ experiment_unmapped: 1 });
  });
  it("a forced experiments failure leaves the report done with the section failed", async () => {
    const { w, deps: dd } = await mk();
    const r = await runReport(dd, { projectId: "p1", insightRunIds: [w.run], budget: budget(), forceFail: "experiments" });
    expect(r.status).toBe("done");
    expect(r.sections.find((s) => s.sectionId === "experiments")?.status).toBe("failed");
    expect(r.sections.find((s) => s.sectionId === "executive")).toBeTruthy();
  });
  it("a writer that throws only fails the experiments section", async () => {
    const { w, deps: dd } = await mk(async () => { throw new Error("boom"); });
    const r = await runReport(dd, { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    expect(r.status).toBe("done");
    expect(r.sections.find((s) => s.sectionId === "experiments")?.status).toBe("failed");
  });
  it("the read-through never sees or edits an experiment basis", async () => {
    const { w, deps: dd } = await mk();
    const prompts: string[] = [];
    const readThrough = async (p: string) => { prompts.push(p); return { kind: "ok" as const, edits: [], usage: { inputTokens: 1, outputTokens: 1 } }; };
    const r = await runReport({ ...dd, readThrough }, { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    expect(prompts).toHaveLength(1);
    expect(prompts[0]).not.toContain('name="experiments"');
    expect(r.sections.find((s) => s.sectionId === "experiments")?.experiments).toHaveLength(1);
  });
  it("without an experiment writer the section stays the named gap", async () => {
    const { w, deps: dd } = await mk();
    const { experimentWriter: _drop, ...bare } = dd;
    const r = await runReport(bare, { projectId: "p1", insightRunIds: [w.run], budget: budget() });
    expect(r.sections.find((s) => s.sectionId === "experiments")?.gaps).toEqual([{ reason: "section_not_available" }]);
  });
});
