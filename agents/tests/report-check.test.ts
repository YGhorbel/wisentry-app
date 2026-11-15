import { describe, expect, it } from "vitest";
import { lintProse } from "../src/report/lint";
import { checkSection, checkSentence, type CheckCtx } from "../src/report/check";
import { numbersIn, UNCHECKABLE } from "../src/report/wording";
import { isReasonId } from "../src/reasons";

const ctx: CheckCtx = {
  brandNames: ["Lumen"],
  claims: new Map([
    ["clm_aaaaaaaaaaaaaaaaaaaa", { text: "Freelancers on r/personalfinance ask for a tool that splits invoices across 3 clients.", quotes: ["I need something that splits invoices between my 3 clients without a spreadsheet"] }],
    ["clm_bbbbbbbbbbbbbbbbbbbb", { text: "Reviewers complain that Halo stings sensitive skin.", quotes: ["Halo made my face sting for hours"] }],
  ]),
};
const A = "clm_aaaaaaaaaaaaaaaaaaaa", B = "clm_bbbbbbbbbbbbbbbbbbbb";

describe("wording", () => {
  it("finds numbers and uncheckable words", () => {
    expect(numbersIn("3 clients, 12 posts")).toEqual(["3", "12"]);
    expect(UNCHECKABLE.test("they never reply")).toBe(true);
    expect(UNCHECKABLE.test("they ask for a tool")).toBe(false);
  });
});

describe("lint (P7)", () => {
  it("passes plain prose", () => expect(lintProse("Freelancers ask for a tool that splits invoices.")).toEqual([]));
  it.each([
    ["Our game-changing tool", "hype"], ["Studies show that most founders agree", "invented_stat"], ["It costs $49 a month", "money"],
    ["A Revnu alternative", "competitor_name"], ["Let's dive into the data", "filler"],
  ])("flags %s", (text, rule) => expect(lintProse(text)).toContain(rule));
});

describe("checkSentence", () => {
  const ok = (text: string, ids = [A]) => checkSentence({ text, claimIds: ids }, ctx);
  it("accepts a sentence that stays inside its claims", () => {
    expect(ok("Freelancers ask for a tool that splits invoices across 3 clients.")).toEqual({ ok: true });
  });
  it("rejects an unknown claim id and an empty list", () => {
    expect(ok("Freelancers ask for a tool.", ["clm_cccccccccccccccccccc"])).toEqual({ ok: false, reason: "sentence_unmapped" });
    expect(ok("Freelancers ask for a tool.", [])).toEqual({ ok: false, reason: "sentence_unmapped" });
  });
  it("rejects more than 5 claim ids", () => {
    expect(ok("Freelancers ask for a tool.", [A, B, A, B, A, B])).toEqual({ ok: false, reason: "sentence_unmapped" });
  });
  it("rejects bad shape: empty, long, two sentences", () => {
    expect(ok("  ")).toEqual({ ok: false, reason: "sentence_shape" });
    expect(ok("Freelancers ask. ".repeat(30))).toEqual({ ok: false, reason: "sentence_shape" });
    expect(ok("Freelancers ask for a tool. They want invoices split.")).toEqual({ ok: false, reason: "sentence_shape" });
  });
  it("rejects a number the claims do not show", () => {
    expect(ok("Freelancers ask for a tool that splits invoices across 7 clients.")).toEqual({ ok: false, reason: "number_not_shown" });
  });
  it("rejects a name the claims do not show, accepts the Brief's product", () => {
    expect(ok("Freelancers ask for a tool like Notion that splits invoices.")).toEqual({ ok: false, reason: "name_not_shown" });
    expect(ok("Freelancers ask for a tool like Lumen that splits invoices.")).toEqual({ ok: true });
  });
  it("rejects absence or total words the claims do not use", () => {
    expect(ok("Freelancers never get a tool that splits invoices.")).toEqual({ ok: false, reason: "uncheckable_wording" });
  });
  it("rejects a sentence with little overlap", () => {
    expect(ok("Founders appreciate transparent onboarding experiences generally.")).toEqual({ ok: false, reason: "low_overlap" });
  });
  it("rejects a banned phrase", () => {
    expect(ok("Freelancers ask for a game-changing tool that splits invoices.")).toEqual({ ok: false, reason: "lint_banned" });
  });
  it("ignores claims that are not cited when judging numbers", () => {
    expect(ok("Reviewers complain that Halo stings sensitive skin across 3 clients.", [B])).toEqual({ ok: false, reason: "number_not_shown" });
  });
});

describe("checkSection", () => {
  it("keeps good sentences, counts dropped ones by reason id, never text", () => {
    const r = checkSection([
      { text: "Freelancers ask for a tool that splits invoices across 3 clients.", claimIds: [A] },
      { text: "Freelancers ask for a tool that splits invoices across 9 clients.", claimIds: [A] },
      { text: "Reviewers complain that Halo stings sensitive skin.", claimIds: [B] },
    ], ctx);
    expect(r.kept.map((s) => s.claimIds)).toEqual([[A], [B]]);
    expect(r.kept.every((s) => /^snt_[a-z0-9]{20}$/.test(s.id))).toBe(true);
    expect(r.dropped).toEqual({ number_not_shown: 1 });
    expect(JSON.stringify(r.dropped)).not.toContain("clients");
  });
  it("every reason the check can return is a registered reason id", () => {
    for (const id of ["sentence_unmapped", "sentence_shape", "number_not_shown", "name_not_shown", "uncheckable_wording", "low_overlap", "lint_banned", "partially_supported", "section_failed", "section_not_available", "insight_run_unavailable", "readthrough_reverted", "readthrough_skipped", "gapfill_no_result", "gapfill_capped"]) expect(isReasonId(id)).toBe(true);
  });
});
