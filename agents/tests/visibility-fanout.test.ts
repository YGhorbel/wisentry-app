import { describe, expect, it } from "vitest";
import { fanoutRollup, isStopWord, tokens } from "../src/visibility/fanout";
import type { AnswerRow, Prompt } from "../src/visibility/types";

const P = "proj1";
const prompt = (id: string, text: string): Prompt => ({ id, projectId: P, text, textHash: id, tags: [], systemTags: [], source: "user", enabled: true });
const PROMPTS = [prompt("p1", "What is the best vitamin C serum for sensitive skin?"), prompt("p2", "Is Lumen worth it?")];
let n = 0;
const ans = (day: string, promptId: string, searchQueries: string[], over: Partial<AnswerRow> = {}): AnswerRow => ({
  id: `ans_${++n}`, projectId: P, runId: "r", promptId, engineId: "chatgpt", surface: "api", modelVersion: "m", jobKey: `j${n}`, askedAt: new Date(`${day}T10:00:00Z`), day,
  status: "ok", text: "t", textHash: "h", citations: [], sources: [], searchQueries, inputTokens: 1, outputTokens: 1, costUsd: 0, judgeStatus: "judged", ...over,
});

describe("tokens", () => {
  it("lowercases, splits on anything that is not a letter or digit, keeps accents and numbers, drops one-letter words", () => {
    expect(tokens("Best vitamin-C serum 2026, café!")).toEqual(["best", "vitamin", "serum", "2026", "café"]);
    expect(tokens("a b 7")).toEqual(["7"]);
    expect(isStopWord("the")).toBe(true);
    expect(isStopWord("serum")).toBe(false);
  });
});

describe("fanoutRollup", () => {
  const today = "2026-11-10";
  const answers = [
    ans("2026-11-10", "p1", ["best vitamin c serum sensitive skin reddit", "Best  Vitamin C serum sensitive skin reddit", "lumen serum review"]),
    ans("2026-11-09", "p1", ["best gentle vitamin c 2026"]),
    ans("2026-11-09", "p2", ["lumen serum review"], { engineId: "perplexity" }),
    ans("2026-11-08", "p2", [], { engineId: "claude" }), // engine told us nothing
    ans("2026-11-08", "p1", [], { engineId: "perplexity" }),
    ans("2026-10-01", "p1", ["too old"]), // outside the window
    ans("2026-11-10", "p1", ["failed answer"], { status: "failed" }),
  ];
  const r = fanoutRollup(answers, PROMPTS, { today, rangeDays: 7 });

  it("counts fan-out runs and reports silent engines as unknown, not zero", () => {
    expect(r.stats.totalRuns).toBe(5);
    expect(r.stats.fanoutRuns).toBe(3);
    expect(r.stats.avgQueriesPerFanoutRun).toBe(1.3); // 4 distinct queries over 3 runs
    expect(r.stats.byModel).toEqual([
      { model: "ChatGPT", engineId: "chatgpt", fanoutRuns: 2, unknown: 0 },
      { model: "Claude", engineId: "claude", fanoutRuns: 0, unknown: 1 },
      { model: "Perplexity", engineId: "perplexity", fanoutRuns: 1, unknown: 1 },
    ]);
  });
  it("folds case and spacing, so a query repeated inside one answer counts once", () => {
    const p1 = r.prompts.find((p) => p.id === "p1")!;
    expect(p1).toMatchObject({ text: PROMPTS[0].text, fanoutRuns: 2, queries: 3, avg: 1.5 }); // 3 distinct queries over 2 runs
    expect(p1.variations).toEqual([{ query: "best gentle vitamin c 2026", count: 1 }, { query: "best vitamin c serum sensitive skin reddit", count: 1 }, { query: "lumen serum review", count: 1 }]);
    expect(r.prompts[0].id).toBe("p1"); // most fan-out runs first
  });
  it("ranks queries across prompts with the prompts behind them", () => {
    const top = r.topQueries.find((q) => q.query === "lumen serum review")!;
    expect(top).toMatchObject({ runs: 2, prompts: 2 });
    expect(top.promptRefs).toEqual([{ promptId: "p1", promptValue: PROMPTS[0].text, runs: 1 }, { promptId: "p2", promptValue: PROMPTS[1].text, runs: 1 }]);
    expect(r.topQueries[0].runs).toBe(2);
  });
  it("counts terms without stop words", () => {
    const t = Object.fromEntries(r.terms.map((x) => [x.term, x.count]));
    expect(t.serum).toBe(3); // run A: two distinct queries with "serum"; the p2 run: one
    expect(t.reddit).toBe(1);
    expect(t.the).toBeUndefined();
  });
  it("compares the prompt's words with the queries' words, as a share of fan-out runs", () => {
    const w = (list: { word: string; count: number; sharePct: number; isStop: boolean }[], word: string) => list.find((x) => x.word === word);
    // p1 run A queries: {best vitamin c serum sensitive skin reddit lumen review}; run B: {best gentle vitamin c 2026}; p2 run: {lumen serum review}
    expect(w(r.wordChanges.added, "reddit")).toMatchObject({ count: 1, sharePct: 33 });
    expect(w(r.wordChanges.added, "gentle")).toMatchObject({ count: 1 });
    expect(w(r.wordChanges.preserved, "vitamin")).toMatchObject({ count: 2, sharePct: 67, isStop: false });
    expect(w(r.wordChanges.dropped, "what")).toMatchObject({ count: 2, isStop: true }); // dropped from both p1 runs
    expect(w(r.wordChanges.dropped, "worth")).toMatchObject({ count: 1 });
  });
  it("returns zeros and empty lists when no engine searched, never NaN", () => {
    const e = fanoutRollup([ans("2026-11-10", "p1", [])], PROMPTS, { today, rangeDays: 7 });
    expect(e.stats).toMatchObject({ totalRuns: 1, fanoutRuns: 0, avgQueriesPerFanoutRun: 0 });
    expect(e.prompts).toEqual([]);
    expect(e.wordChanges.added).toEqual([]);
  });
});
