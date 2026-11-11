import { describe, expect, it } from "vitest";
import { scoreSite, type Judge } from "../src/brief/score";
import { emptyBrief, missing, type Extraction } from "../src/brief/schema";

const exp = (o: Partial<Extraction> = {}): Extraction => ({ product: missing(), oneLiner: missing(), audience: missing(), problem: missing(), competitors: missing(), keywords: missing(), countries: missing(), ...o });
const obs = (value: string) => ({ status: "observed" as const, value, quote: value });
const PAGE = "Acme Treats Owners A bank Boredom Ghost Corp page";
const judge = (eq: boolean, sup = true): Judge => ({ equivalent: async (i) => i.map(() => eq), supported: async (i) => i.map(() => sup) });
const brief = (o: Record<string, unknown> = {}) => ({ ...emptyBrief({ projectId: "p", createdBy: "site" }), ...o });

describe("scoreSite", () => {
  it("all missing on both sides is fully correct", async () => {
    const r = await scoreSite(exp(), brief(), PAGE, judge(true));
    expect(r).toMatchObject({ correct: 7, total: 7, unsupported: [], extras: [] });
  });
  it("counts a match, a miss, a wrong value and an extra", async () => {
    const e = exp({ product: obs("Acme"), oneLiner: obs("Treats"), audience: obs("Owners") });
    const b = brief({ product: obs("Acme"), oneLiner: obs("A bank"), problem: obs("Boredom") });
    const j: Judge = { equivalent: async (i) => i.map((x) => x.expected === "Acme"), supported: async (i) => i.map(() => true) };
    const r = await scoreSite(e, b, PAGE, j);
    expect(r.perField).toMatchObject({ product: "correct", oneLiner: "wrong", audience: "miss", problem: "extra", competitors: "correct" });
    expect(r.correct).toBe(4); // product + competitors, keywords, countries (all correctly missing)
    expect(r.extras).toEqual(["problem"]);
  });
  it("flags observed values the page does not support as unsupported (invented)", async () => {
    const b = brief({ product: obs("Ghost Corp") });
    const r = await scoreSite(exp({ product: obs("Acme") }), b, PAGE, judge(false, false));
    expect(r.unsupported).toEqual(["product"]);
  });
  it("only observed fields are checked for support", async () => {
    let calls = 0;
    const j: Judge = { equivalent: async (i) => i.map(() => true), supported: async (i) => (calls += i.length, i.map(() => true)) };
    await scoreSite(exp(), brief({ keywords: { status: "inferred", value: ["x"] } }), PAGE, j);
    expect(calls).toBe(0);
  });
});

describe("present-field accuracy", () => {
  it("counts only fields the key says are present", async () => {
    const e = exp({ product: obs("Acme"), audience: obs("Owners") });
    const b = brief({ product: obs("Acme") });
    const r = await scoreSite(e, b, PAGE, judge(true));
    expect(r).toMatchObject({ presentTotal: 2, presentCorrect: 1, correct: 6 });
  });
  it("an observed field whose quote is not on the page is unsupported without asking the judge", async () => {
    let calls = 0;
    const j: Judge = { equivalent: async (i) => i.map(() => true), supported: async (i) => (calls += i.length, i.map(() => true)) };
    const r = await scoreSite(exp(), brief({ product: { status: "observed", value: "X", quote: "not here at all" } }), PAGE, j);
    expect(r.unsupported).toEqual(["product"]);
    expect(calls).toBe(0);
  });
});

describe("batching", () => {
  it("asks the judge at most once per question type per site", async () => {
    let supCalls = 0, eqCalls = 0;
    const j: Judge = { equivalent: async (i) => (eqCalls++, i.map(() => true)), supported: async (i) => (supCalls++, i.map(() => true)) };
    const e = exp({ product: obs("Acme"), oneLiner: obs("Treats"), audience: obs("Owners") });
    const b = brief({ product: obs("Acme"), oneLiner: obs("Treats"), audience: obs("Owners") });
    await scoreSite(e, b, PAGE, j);
    expect(supCalls).toBe(1);
    expect(eqCalls).toBe(1);
  });
});
