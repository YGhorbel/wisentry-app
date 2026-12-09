import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ece, expectedPositions, kappa, summarize, verdictAt, type EvalRow } from "../src/visibility/eval/score";
import { effectiveLabels, loadSet, parseSet } from "../src/visibility/eval/set";

const row = (id: string, label: EvalRow["label"], pred: EvalRow["pred"], extra: Partial<EvalRow> = {}): EvalRow => ({ id, block: "base", kase: "plain", lang: "en", entity: "Lumen", label, pred, ...extra });

describe("summarize", () => {
  const rows: EvalRow[] = [
    row("1", { verdict: "positive", hint: "gentle" }, { verdict: "positive", chosen: "Lumen is gentle.", first: "Lumen is gentle." }),
    row("2", { verdict: "negative", hint: "avoid" }, { verdict: "positive", chosen: "something else", first: "something else" }),
    row("3", { verdict: "no_info" }, { verdict: "no_info" }),
    row("4", { verdict: "positive", hint: "great" }, { verdict: "no_info" }),
    row("5", { verdict: "neutral", hint: "listed" }, undefined),
  ];
  const s = summarize(rows);
  it("counts unjudged rows apart and computes coverage", () => {
    expect(s.total).toBe(5);
    expect(s.judged).toBe(4);
    expect(s.unjudged).toBe(1);
    expect(s.coverage).toBeCloseTo(0.8, 6);
  });
  it("computes mention precision, recall and F1 on judged rows with Wilson intervals", () => {
    expect(s.mention).toMatchObject({ tp: 2, fp: 0, fn: 1, tn: 1 });
    expect(s.mention.precision.value).toBe(1);
    expect(s.mention.recall.value).toBeCloseTo(2 / 3, 6);
    expect(s.mention.f1.value).toBeCloseTo(4 / 5, 6);
    expect(s.mention.recall.ci![0]).toBeLessThan(2 / 3);
    expect(s.mention.recall.ci![1]).toBeGreaterThan(2 / 3);
  });
  it("computes 7-way verdict accuracy and sentiment accuracy on rows that are both labelled and predicted as mentions", () => {
    expect(s.verdict.k).toBe(2);
    expect(s.verdict.n).toBe(4);
    expect(s.sentiment).toMatchObject({ k: 1, n: 2 }); // rows 1 and 2: positive/positive right, negative/positive wrong
  });
  it("scores passage agreement against the hint, and against the first-passage rule", () => {
    expect(s.passage).toMatchObject({ k: 1, n: 2 });
    expect(s.passageBaseline).toMatchObject({ k: 1, n: 2 });
  });
  it("applies a mention threshold to probabilities when the predictor gave them", () => {
    const p = [row("a", { verdict: "positive", hint: "x" }, { verdict: "no_info", mentionProb: 0.4 }), row("b", { verdict: "no_info" }, { verdict: "no_info", mentionProb: 0.1 })];
    expect(summarize(p, { threshold: 0.5 }).mention).toMatchObject({ tp: 0, fn: 1, tn: 1 });
    expect(summarize(p, { threshold: 0.3 }).mention).toMatchObject({ tp: 1, fn: 0, tn: 1 });
  });
  it("handles an empty set without NaN", () => {
    const e = summarize([]);
    expect(e.mention.f1.value).toBeNull();
    expect(e.verdict.value).toBeNull();
  });
});

describe("helpers", () => {
  it("verdictAt picks the best mention verdict above the threshold and the best other verdict below", () => {
    const probs = { positive: 0.2, neutral: 0.15, negative: 0.05, mixed: 0, other_meaning: 0.1, other_company: 0, no_info: 0.5 };
    expect(verdictAt(probs, 0.5)).toBe("no_info");
    expect(verdictAt(probs, 0.3)).toBe("positive");
  });
  it("kappa is 1 for perfect agreement, about 0 for chance, and 0 for a single class", () => {
    expect(kappa([["a", "a"], ["b", "b"], ["a", "a"], ["b", "b"]])).toBeCloseTo(1, 6);
    expect(kappa([["a", "b"], ["b", "a"], ["a", "a"], ["b", "b"]])).toBeCloseTo(0, 6);
    expect(kappa([["a", "a"], ["a", "a"]])).toBe(0);
  });
  it("ece is 0 when confidence matches accuracy", () => {
    const pts = [...Array(10).fill(0).map((_, i) => ({ p: 0.9, correct: i < 9 }))];
    expect(ece(pts, 10)).toBeCloseTo(0, 6);
    expect(ece(Array(10).fill({ p: 0.9, correct: false }), 10)).toBeCloseTo(0.9, 6);
    expect(ece([], 10)).toBeNull();
  });
  it("expectedPositions ranks entities by first appearance among those labelled as mentions", () => {
    const pos = expectedPositions("Halo is old. Lumen is new.", { Lumen: { verdict: "positive" }, Halo: { verdict: "neutral" }, Other: { verdict: "no_info" } });
    expect(pos).toEqual({ Halo: 1, Lumen: 2 });
  });
});

describe("labelled set", () => {
  const rows = loadSet(new URL("../fixtures/visibility/judge-set.jsonl", import.meta.url).pathname);
  it("has the planned 78 answers in the planned blocks and cases", () => {
    expect(rows).toHaveLength(78);
    const count = (f: (r: (typeof rows)[number]) => boolean) => rows.filter(f).length;
    expect(count((r) => r.block === "base")).toBe(54);
    expect(count((r) => r.block === "hard")).toBe(24);
    const byCase = (c: string) => count((r) => r.case === c);
    expect(Object.fromEntries(["plain", "negative", "mixed", "competitor_only", "everyday_word", "variant", "non_english", "unlike", "instead_of", "not_recommended", "sarcasm"].map((c) => [c, byCase(c)]))).toEqual({
      plain: 18, negative: 8, mixed: 6, competitor_only: 8, everyday_word: 6, variant: 4, non_english: 4, unlike: 6, instead_of: 6, not_recommended: 6, sarcasm: 6,
    });
  });
  it("has the four non-English languages and nothing else non-English", () => {
    expect(rows.filter((r) => r.lang !== "en").map((r) => r.lang).sort()).toEqual(["de", "es", "fr", "pt"]);
  });
  it("labels every tracked entity, uses real verdicts, and has a hint that appears in the text for every mention", () => {
    const ids = new Set<string>();
    for (const r of rows) {
      expect(ids.has(r.id), r.id).toBe(false);
      ids.add(r.id);
      expect(r.text.length, r.id).toBeLessThanOrEqual(20_000);
      const names = [r.brand.name, ...r.competitors.map((c) => c.name)];
      expect(Object.keys(r.labels).sort(), r.id).toEqual([...names].sort());
      for (const [name, l] of Object.entries(effectiveLabels(r))) {
        if (["positive", "neutral", "negative", "mixed"].includes(l.verdict)) {
          expect(l.hint, `${r.id}/${name}`).toBeTruthy();
          expect(r.text.toLowerCase(), `${r.id}/${name}`).toContain(l.hint!.toLowerCase());
        }
      }
    }
  });
  it("covers every verdict and a mix of mentioned and unnamed entities", () => {
    const verdicts = new Set(rows.flatMap((r) => Object.values(r.labels).map((l) => l.verdict)));
    expect([...verdicts].sort()).toEqual(["mixed", "negative", "neutral", "no_info", "other_meaning", "positive"].concat(verdicts.has("other_company") ? ["other_company"] : []).sort());
    expect(verdicts.has("other_meaning")).toBe(true);
  });
  it("is fictional: no real customer or brand names from the project", () => {
    const blob = readFileSync(new URL("../fixtures/visibility/judge-set.jsonl", import.meta.url), "utf8");
    for (const bad of ["Revnu", "Habitica", "Duolingo", "Wisentry"]) expect(blob).not.toContain(bad);
  });
  it("lets the founder's own labels override the drafted ones", () => {
    const r = parseSet(JSON.stringify({ ...rows[0], yourLabels: { [rows[0].brand.name]: { verdict: "negative", hint: rows[0].labels[rows[0].brand.name].hint ?? "x" } } }))[0];
    expect(effectiveLabels(r)[r.brand.name].verdict).toBe("negative");
  });
  it("rejects a label for an entity that is not tracked, or an unknown verdict", () => {
    expect(() => parseSet(JSON.stringify({ ...rows[0], labels: { ...rows[0].labels, Ghost: { verdict: "positive", hint: "x" } } }))).toThrow();
    expect(() => parseSet(JSON.stringify({ ...rows[0], labels: { [rows[0].brand.name]: { verdict: "great" } } }))).toThrow();
  });
});

import { evaluateSet, percentile } from "../src/visibility/eval/run";
import type { MentionJudge } from "../src/visibility/judge/llm";

describe("evaluateSet", () => {
  const set = loadSet(new URL("../fixtures/visibility/judge-set.jsonl", import.meta.url).pathname);
  // An oracle answers with the drafted labels, so what is left is the pipeline itself (pre-pass, quote, position).
  const oracle: MentionJudge = async (input) => {
    const row = set.find((r) => input.answerText.startsWith(r.text.slice(0, 15).replace(/[*`]/g, "")) || input.answerText.includes(r.text.slice(0, 20)));
    return {
      kind: "ok", usage: { inputTokens: 0, outputTokens: 0 }, model: "oracle",
      results: input.entities.map((e) => ({ key: e.key, verdict: (row ? effectiveLabels(row)[e.name]?.verdict : undefined) ?? "no_info", passageId: e.passages[0]?.id ?? null })),
    };
  };
  it("returns one row per answer and tracked entity, with predictions from the real pipeline", async () => {
    const run = await evaluateSet(set, oracle);
    expect(run.rows).toHaveLength(167);
    expect(run.rows.every((r) => r.pred !== undefined)).toBe(true);
    const s = summarize(run.rows);
    expect(s.coverage).toBe(1);
    // The oracle is right wherever the pre-pass sees the entity; the misspelled brand ("Lumenn") is the one it cannot see.
    expect(s.mention.fn).toBeGreaterThanOrEqual(1);
    expect(s.mention.fp).toBe(0);
    expect(s.mention.recall.value!).toBeGreaterThan(0.95);
    const misspelled = run.rows.find((r) => r.id === "b050" || (r.kase === "variant" && r.entity === "Lumen" && r.label.hint === "buy Lumenn"));
    expect(misspelled?.pred?.verdict).toBe("no_info");
  });
  it("leaves a row unjudged when the judge is unavailable, and counts the cause", async () => {
    const down: MentionJudge = async () => ({ kind: "unavailable", cause: "unreachable" });
    const run = await evaluateSet(set.slice(0, 6), down);
    expect(run.causes.unreachable).toBeGreaterThan(0);
    expect(run.rows.some((r) => r.pred === undefined)).toBe(true);
    expect(summarize(run.rows).coverage).toBeLessThan(1);
  });
  it("records the chosen passage text and the first-passage rule for mention rows", async () => {
    const run = await evaluateSet(set.slice(0, 3), oracle);
    const withPassage = run.rows.filter((r) => r.pred?.chosen);
    expect(withPassage.length).toBeGreaterThan(0);
    expect(withPassage.every((r) => typeof r.pred!.first === "string")).toBe(true);
  });
  it("records the judge models it ran on and labels a free-model run (#205)", async () => {
    const as = (model: string): MentionJudge => async (input, o) => ({ ...(await oracle(input, o)), model } as never);
    const free = await evaluateSet(set.slice(0, 2), as("groq/openai/gpt-oss-20b"));
    expect(free.models).toEqual(["groq/openai/gpt-oss-20b"]);
    expect(free.provenance).toEqual({ models: [{ id: "groq/openai/gpt-oss-20b", free: true }], free: true, label: "free model, not comparable to Bedrock" });
    const bedrock = await evaluateSet(set.slice(0, 2), as("bedrock/amazon.nova-lite-v1:0"));
    expect(bedrock.provenance).toMatchObject({ free: false, label: null });
    const down = await evaluateSet(set.slice(0, 1), async () => ({ kind: "unavailable", cause: "unreachable" }));
    expect(down.models).toEqual([]);
    expect(down.provenance).toEqual({ models: [], free: false, label: null });
  });
  it("percentile picks nearest-rank values and handles empty input", () => {
    expect(percentile([5, 1, 3, 2, 4], 0.5)).toBe(3);
    expect(percentile([5, 1, 3, 2, 4], 0.95)).toBe(5);
    expect(percentile([], 0.5)).toBeNull();
  });
});
