import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AnswerFixtureSchema, checkBars, scoreCase, summarise, type CaseScore } from "../src/answer/eval";
import type { AnswerResult } from "../src/answer/run";
import { wilson } from "../src/listener/stats";
import { main } from "../scripts/eval-answer";

const FIXTURE = JSON.parse(readFileSync(fileURLToPath(new URL("../fixtures/answer/asks.json", import.meta.url)), "utf8"));
const cov = (kept: number, drafted: number) => ({ drafted, kept, dropped: drafted - kept, ratio: drafted ? kept / drafted : 0 });
const claimOn = (ids: string[]) => ({ text: "t", claimType: "demand", evidenceIds: ids, strength: "strong", kind: "observed", status: "verified" });
const res = (claims: ReturnType<typeof claimOn>[], over: Partial<AnswerResult["answer"]> = {}, stop?: AnswerResult["stop"]): AnswerResult =>
  ({ answer: { claims, gaps: [], coverage: cov(claims.length, claims.length), ...over } as AnswerResult["answer"], ...(stop ? { stop } : {}) });
const idOf = (k: string) => `id-${k}`;
const s = (over: Partial<CaseScore>): CaseScore => ({ id: "a", answerable: true, abstained: false, kept: 0, grounded: 0, ratio: 0, ...over });

afterEach(() => vi.restoreAllMocks());

describe("AnswerFixtureSchema", () => {
  const base = { ledger: [{ key: "a1", text: "x" }], asks: [{ id: "q1", ask: "y", answerable: true, relevant: ["a1"] }] };
  it("accepts a minimal fixture and the shipped one", () => {
    expect(AnswerFixtureSchema.safeParse(base).success).toBe(true);
    expect(AnswerFixtureSchema.safeParse(FIXTURE).success).toBe(true);
  });
  it("rejects duplicate keys, duplicate ids, unknown relevant keys, an answerable ask with no rows and extra fields", () => {
    expect(AnswerFixtureSchema.safeParse({ ...base, ledger: [...base.ledger, ...base.ledger] }).success).toBe(false);
    expect(AnswerFixtureSchema.safeParse({ ...base, asks: [...base.asks, ...base.asks] }).success).toBe(false);
    expect(AnswerFixtureSchema.safeParse({ ...base, asks: [{ ...base.asks[0], relevant: ["zz"] }] }).success).toBe(false);
    expect(AnswerFixtureSchema.safeParse({ ...base, asks: [{ ...base.asks[0], relevant: [] }] }).success).toBe(false);
    expect(AnswerFixtureSchema.safeParse({ ...base, extra: 1 }).success).toBe(false);
  });
});

describe("scoreCase", () => {
  const c = { id: "q1", ask: "y", answerable: true, relevant: ["a1", "a2"] };
  it("a claim is grounded only when every evidence id sits in the relevant rows", () => {
    const r = res([claimOn(["id-a1"]), claimOn(["id-a1", "id-b9"]), claimOn(["id-a2", "id-a1"])]);
    expect(scoreCase(c, r, idOf)).toEqual({ id: "q1", answerable: true, abstained: false, kept: 3, grounded: 2, ratio: 1 });
  });
  it("records abstain and stop", () => {
    const r = res([], { abstained: "too_few_rows", coverage: cov(0, 0) }, "budget");
    expect(scoreCase({ ...c, answerable: false, relevant: [] }, r, idOf)).toMatchObject({ abstained: true, stop: "budget", kept: 0, ratio: 0 });
  });
});

describe("summarise and checkBars", () => {
  it("exact metrics and Wilson bounds on a tiny set", () => {
    const m = summarise([
      s({ id: "a", kept: 3, grounded: 3, ratio: 1 }),
      s({ id: "b", kept: 1, grounded: 0, ratio: 0.5 }),
      s({ id: "c", abstained: true, ratio: 0 }), // false abstain
      s({ id: "d", answerable: false, abstained: true }), // true abstain
      s({ id: "e", answerable: false, abstained: true, stop: "budget" }),
      s({ id: "f", answerable: false, kept: 1, grounded: 0 }), // missed abstain
    ]);
    expect(m).toMatchObject({ asks: 6, answerable: 3, abstained: 3, stops: 1, kept: 5, accuracy: 0.6, coverage: 0.5, abstainPrecision: 0.6667, abstainRecall: 0.6667 });
    expect(m.accuracyCI).toEqual(wilson(3, 5));
    expect(m.abstainPrecisionCI).toEqual(wilson(2, 3));
    expect(m.abstainRecallCI).toEqual(wilson(2, 3));
    expect(checkBars(m).map((b) => [b.name, b.ok])).toEqual([["accuracy", false], ["coverage", true], ["abstainPrecision", false], ["abstainRecall", false]]);
  });
  it("nothing to count is null, never 0, and a null bar is not ok", () => {
    const m = summarise([s({ answerable: true })]);
    expect(m.accuracy).toBeNull();
    expect(m.accuracyCI).toBeNull();
    expect(m.abstainPrecision).toBeNull();
    expect(m.abstainRecall).toBeNull();
    expect(checkBars(m).find((b) => b.name === "accuracy")?.ok).toBe(false);
  });
});

describe("eval-answer script", () => {
  const io = () => { const out: string[] = []; const err: string[] = []; return { out, err, deps: { fixture: () => FIXTURE, out: (x: string) => out.push(x), err: (x: string) => err.push(x) } }; };

  it("fixture mode on the shipped fixture prints all four metrics and exits 0, with no ask or quote text", async () => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    const t = io();
    expect(await main([], {}, t.deps)).toBe(0);
    const all = t.out.join("\n");
    expect(all).toContain("plumbing only, not a quality result");
    for (const name of ["accuracy", "coverage", "abstainPrecision", "abstainRecall"]) expect(all).toMatch(new RegExp(`\\b${name}\\s+\\d\\.\\d{3}`));
    expect(all).toMatch(/asks 40 {2}answerable 24/);
    for (const bad of ["groceries", "flatmate", "rent", "electricity"]) expect(all.toLowerCase()).not.toContain(bad);
    expect(t.err).toEqual([]);
  }, 30_000);

  it("--live is refused with exit 2 and runs nothing", async () => {
    const t = io();
    const fixture = vi.fn(() => FIXTURE);
    expect(await main(["--live"], {}, { ...t.deps, fixture })).toBe(2);
    expect(t.err[0]).toContain("founder yes");
    expect(fixture).not.toHaveBeenCalled();
    expect(t.out).toEqual([]);
  });

  it("an unknown argument is exit 2; an invalid fixture is exit 1", async () => {
    const a = io();
    expect(await main(["--bogus"], {}, a.deps)).toBe(2);
    const b = io();
    expect(await main([], {}, { ...b.deps, fixture: () => ({ ledger: [] }) })).toBe(1);
    expect(b.err[0]).toContain("fixture is invalid");
  });
});
