import { describe, expect, it } from "vitest";
import { RULES } from "../src/ledger/schema";
import { MINE_DROP_RULES } from "../src/insights/quotes";
import { REASONS, countByReason, isReasonId, toReasonId } from "../src/reasons";

describe("reasons registry", () => {
  it("registers every Verifier rule", () => {
    for (const id of RULES) expect(isReasonId(id), id).toBe(true);
  });
  it("registers every quote-miner drop rule", () => {
    for (const id of MINE_DROP_RULES) expect(isReasonId(id), id).toBe(true);
  });
  it("registers the reasons already used by the Listener and insights", () => {
    for (const id of ["stale", "duplicate", "viral", "guard_blocked", "insufficient_evidence", "answer_error", "answer_fallback", "wrong_claim_type", "budget", "injection_blocked", "quote_not_in_post"]) expect(isReasonId(id), id).toBe(true);
  });
  it("counts unknown labels as other and never merges them into a real id", () => {
    expect(toReasonId("stale")).toBe("stale");
    expect(toReasonId("something_new")).toBe("other");
    expect(countByReason(["stale", "stale", "something_new", "duplicate"])).toEqual({ stale: 2, other: 1, duplicate: 1 });
  });
  it("has unique snake_case ids with a label and a when", () => {
    const ids = REASONS.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const x of REASONS) { expect(x.id).toMatch(/^[a-z][a-z0-9_]*$/); expect(x.label.length).toBeGreaterThan(0); expect(x.when.length).toBeGreaterThan(0); }
  });
});
