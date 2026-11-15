import { describe, expect, it } from "vitest";
import { isReasonId } from "../src/reasons";
import { SectionResultSchema } from "../src/report/schema";
import { CHANNELS, CHANNEL_METRICS, DECISION_RULES, ExperimentAnswerSchema, ExperimentSchema, METRICS } from "../src/report/experiments-schema";
import { buildDecisionRule, checkExperiment, dedupeExperiments, type ExperimentCtx } from "../src/report/experiments-check";

const SEG = "clm_aaaaaaaaaaaaaaaaaaaa", OBJ = "clm_bbbbbbbbbbbbbbbbbbbb", OTHER = "clm_cccccccccccccccccccc";
const ctx: ExperimentCtx = {
  brandNames: ["Lumen"],
  segmentIds: new Set([SEG]),
  claims: new Map([
    [SEG, { text: "Freelancers on r/personalfinance ask for a tool that splits invoices across clients.", quotes: ["I need something that splits invoices between my clients without a spreadsheet"] }],
    [OBJ, { text: "Reviewers hesitate because spreadsheets feel safer than a new invoicing tool.", quotes: ["I keep my invoices in a spreadsheet because I do not trust a new tool"] }],
  ]),
};
const good = {
  change: "Show a split-invoice example on the landing page",
  basis: { text: "Freelancers ask for a tool that splits invoices across clients.", claimIds: [SEG] },
  audienceClaimId: SEG, channel: "landing_page", metric: "signup_rate",
};
const run = (over: Record<string, unknown> = {}) => checkExperiment({ ...good, ...over } as never, ctx);

describe("schemas", () => {
  it("the model answer drops unknown keys and keeps the fields we use", () => {
    const p = ExperimentAnswerSchema.parse({ experiments: [{ ...good, extra: 1, basis: { ...good.basis, more: true } }] });
    expect(p.experiments[0]).not.toHaveProperty("extra");
    expect(p.experiments[0].basis).not.toHaveProperty("more");
  });
  it("every channel has metrics that exist, and every metric has a rule", () => {
    for (const c of CHANNELS) { expect(CHANNEL_METRICS[c].length).toBeGreaterThan(0); for (const m of CHANNEL_METRICS[c]) expect(METRICS).toContain(m); }
    for (const m of METRICS) expect(DECISION_RULES[m].minPerArm).toBeGreaterThan(0);
  });
  it("the stored experiment is strict and a section without experiments still parses", () => {
    const r = run(); if (!("experiment" in r)) throw new Error("expected ok");
    expect(() => ExperimentSchema.parse({ ...r.experiment, extra: 1 })).toThrow();
    expect(SectionResultSchema.parse({ sectionId: "experiments", status: "gap", sentences: [], facts: [], gaps: [], dropped: {}, usage: { inputTokens: 0, outputTokens: 0 } }).experiments).toBeUndefined();
    const sec = SectionResultSchema.parse({ sectionId: "experiments", status: "ready", sentences: [], facts: [], gaps: [], dropped: {}, usage: { inputTokens: 0, outputTokens: 0 }, experiments: [r.experiment] });
    expect(sec.experiments).toHaveLength(1);
  });
});

describe("decision rule", () => {
  it("is built by code from the table, with only table numbers in its text", () => {
    for (const m of METRICS) {
      const d = buildDecisionRule(m), t = DECISION_RULES[m];
      expect(d).toMatchObject({ metric: m, direction: "increase", minPerArm: t.minPerArm, maxDays: t.maxDays, minRelativeLiftPct: t.minRelativeLiftPct, source: "default" });
      expect(d.text.match(/\d+/g)!.map(Number).sort()).toEqual([t.minPerArm, t.maxDays, t.minRelativeLiftPct].sort());
    }
  });
});

describe("checkExperiment", () => {
  it("accepts a good draft; claim ids are the union of basis and audience, made by code", () => {
    const r = run({ basis: { text: "Reviewers hesitate because spreadsheets feel safer than a new invoicing tool.", claimIds: [OBJ] } });
    expect(r).toHaveProperty("experiment");
    if ("experiment" in r) {
      expect(r.experiment.claimIds.sort()).toEqual([OBJ, SEG].sort());
      expect(r.experiment.id).toMatch(/^exp_[a-z0-9]{20}$/);
      expect(r.experiment.hypothesis.basis.id).toMatch(/^snt_/);
      expect(r.experiment.decisionRule.metric).toBe("signup_rate");
    }
  });
  it.each([
    ["unknown channel", { channel: "billboard" }], ["unknown metric", { metric: "revenue" }], ["metric not offered on the channel", { channel: "email", metric: "waitlist_joins" }],
    ["empty change", { change: "  " }], ["missing audience", { audienceClaimId: "" }],
  ])("drops %s as experiment_shape", (_n, over) => expect(run(over)).toEqual({ ok: false, reason: "experiment_shape" }));
  it("drops an audience that is not a shipped segment claim, and a basis claim outside the pool", () => {
    expect(run({ audienceClaimId: OBJ })).toEqual({ ok: false, reason: "experiment_unmapped" });
    expect(run({ audienceClaimId: OTHER })).toEqual({ ok: false, reason: "experiment_unmapped" });
    expect(run({ basis: { ...good.basis, claimIds: [OTHER] } })).toEqual({ ok: false, reason: "experiment_unmapped" });
  });
  it("runs the sentence check on the basis and reports its reason", () => {
    expect(run({ basis: { text: "Freelancers ask for a tool that splits invoices across 40 clients.", claimIds: [SEG] } })).toEqual({ ok: false, reason: "number_not_shown" });
  });
  it.each([
    ["a digit", "Show 3 split-invoice examples on the landing page", "experiment_change_number"], ["a name not in the claims", "Show a split-invoice example next to Stripe", "experiment_change_name"],
    ["an absence word", "Show only a split-invoice example on the landing page", "experiment_change_wording"], ["banned prose", "Unlock a game-changing split-invoice example", "experiment_change_wording"],
    ["two sentences", "Show an example. Then add a second one.", "experiment_change_shape"], ["too long", "Show an example " + "x".repeat(170), "experiment_change_shape"],
  ])("refuses a change with %s, by its own reason id", (_n, change, reason) => expect(run({ change })).toEqual({ ok: false, reason }));
  it("allows the Brief's brand name in the change", () => {
    expect(run({ change: "Show Lumen splitting an invoice on the landing page" })).toHaveProperty("experiment");
  });
  it("new reason ids are registered", () => {
    for (const id of ["experiment_shape", "experiment_unmapped", "experiment_change_rejected", "experiment_change_shape", "experiment_change_number", "experiment_change_wording", "experiment_change_name", "experiment_duplicate", "fewer_experiments"]) expect(isReasonId(id)).toBe(true);
  });
});

describe("dedupeExperiments", () => {
  const make = (over: Record<string, unknown>) => { const r = run(over); if (!("experiment" in r)) throw new Error("expected ok"); return r.experiment; };
  it("drops a second experiment with the same channel and the same basis claims, and caps at three", () => {
    const a = make({}), b = make({ metric: "click_through_rate" }), c = make({ channel: "email", metric: "reply_rate" }), d = make({ channel: "content" }), e = make({ channel: "social_ad" });
    const out = dedupeExperiments([a, b, c, d, e]);
    expect(out.kept.map((x) => x.id)).toEqual([a.id, c.id, d.id]);
    expect(out.duplicates).toBe(1);
  });
});
