// Founder chat step 6: the router eval, fixture mode (live mode: eval-router-live.test.ts). A bag-of-words fixture embedder, no model stage, no network, no spend.
import { describe, expect, it } from "vitest";
import bars from "../evals/router-bars.json";
import { main } from "../scripts/eval-router";
import { committedExamples } from "../src/ask-router/examples";
import { BAG_SPACE, bagEmbedder, frozenAsks, paraphrases, runFixtureEval, score } from "../src/ask-router/eval";
import { pad } from "../src/ask-router/keywords";
import { SHOWABLE_WIDGET_IDS } from "../src/registry/widgets-data";

const norm = (s: string) => pad(s).trim();

describe("router eval fixtures", () => {
  it("has 50 frozen asks, 10 per showable id and 10 none, with unique ids", () => {
    const asks = frozenAsks();
    expect(asks).toHaveLength(50);
    expect(new Set(asks.map((a) => a.id)).size).toBe(50);
    for (const id of [...SHOWABLE_WIDGET_IDS, "none"]) expect(asks.filter((a) => a.widgetId === id)).toHaveLength(10);
  });
  it("has 2 paraphrases per ask with the ask's label", () => {
    const asks = new Map(frozenAsks().map((a) => [a.id, a]));
    const ps = paraphrases();
    expect(ps).toHaveLength(100);
    for (const a of asks.values()) expect(ps.filter((p) => p.of === a.id)).toHaveLength(2);
    for (const p of ps) expect(p.widgetId).toBe(asks.get(p.of)?.widgetId);
  });
  it("no ask or paraphrase repeats an example, an ask, or another paraphrase", () => {
    const examples = new Set(committedExamples().map((e) => norm(e.text)));
    const texts = [...frozenAsks().map((a) => norm(a.text)), ...paraphrases().map((p) => norm(p.text))];
    for (const t of texts) expect(examples.has(t)).toBe(false);
    expect(new Set(texts).size).toBe(texts.length);
  });
});

describe("bag-of-words fixture embedder", () => {
  it("is deterministic, in its own space, at 768 dims", async () => {
    const e = bagEmbedder();
    expect(e.space).toEqual(BAG_SPACE);
    const [a, b] = await e(["Rival prices changed", "rival price changed"], "query");
    expect(a).toHaveLength(768);
    expect(a).toEqual(b);
  });
});

describe("score", () => {
  it("counts exact match with a Wilson interval, stage rates, none precision and recall, and confusion", () => {
    const r = score([
      { expected: "share", got: { widgetId: "share", stage: 1, outcome: "hit" } },
      { expected: "share", got: { widgetId: "visibility", stage: 2, outcome: "hit" } },
      { expected: "none", got: { widgetId: "none", stage: 2, outcome: "none" } },
      { expected: "sentiment", got: { widgetId: "none", stage: 2, outcome: "none" } },
      { expected: "none", got: { widgetId: "none", stage: 2, outcome: "unrouted" } },
    ]);
    expect(r.n).toBe(5);
    expect(r.correct).toBe(2);
    expect(r.exact).toBeCloseTo(0.4);
    expect(r.ci?.[0]).toBeLessThan(0.4);
    expect(r.stages).toEqual({ "1": 1, "2": 3, "3": 0, unrouted: 1 });
    expect(r.none).toEqual({ precision: 0.5, recall: 0.5 });
    expect(r.confusion.share).toEqual({ share: 1, visibility: 1 });
    expect(r.confusion.none).toEqual({ none: 1, unrouted: 1 });
    expect(r.byGroup["showing-up"]).toEqual({ n: 2, correct: 1 });
    expect(r.byGroup["ai-answers"]).toEqual({ n: 1, correct: 0 });
  });
});

describe("fixture run against the PROVISIONAL bars", () => {
  it("keeps paraphrases in their own section and costs nothing", async () => {
    const r = await runFixtureEval();
    expect(r.asks.n).toBe(50);
    expect(r.paraphrases.n).toBe(100);
    expect(r.dollarsPerAsk).toBe(0);
    expect(r.asks.stages["3"]).toBe(0);
  });
  it("the bars file is marked PROVISIONAL and the fixture run meets it", async () => {
    expect(String(bars._status)).toMatch(/^PROVISIONAL/);
    const r = await runFixtureEval();
    expect(r.asks.ci?.[0] ?? 0).toBeGreaterThanOrEqual(bars["asks.exact_lo"]);
    expect(r.paraphrases.ci?.[0] ?? 0).toBeGreaterThanOrEqual(bars["paraphrases.exact_lo"]);
  });
  it("is the same on every run (deterministic fixtures, no model)", async () => {
    expect(await runFixtureEval()).toEqual(await runFixtureEval());
  });
});

describe("eval:router CLI", () => {
  const run = async (argv: string[]) => {
    const out: string[] = [], err: string[] = [];
    const code = await main(argv, { out: (s) => out.push(s), err: (s) => err.push(s) });
    return { code, out, err };
  };
  it("--live runs its guards first: with no keys or credentials it refuses before any call (fake-model runs: eval-router-live.test.ts)", async () => {
    const out: string[] = [], err: string[] = [];
    const code = await main(["--live"], { out: (s) => out.push(s), err: (s) => err.push(s), env: {} });
    expect(code).toBe(2);
    expect(out).toEqual([]);
    expect(err.join("\n")).toMatch(/AWS credentials are missing/);
  });
  it("an unknown flag prints the usage", async () => {
    expect((await run(["--nope"])).code).toBe(2);
  });
  it("fixture mode prints both sections, labelled as fixtures, and passes the bars", async () => {
    const r = await run([]);
    expect(r.code).toBe(0);
    const text = r.out.join("\n");
    expect(text).toMatch(/fixture/i);
    expect(text).toMatch(/asks .*exact/);
    expect(text).toMatch(/paraphrases .*exact/);
    expect(text).toMatch(/PROVISIONAL/);
  });
});
