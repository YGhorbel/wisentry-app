import { describe, expect, it } from "vitest";
import { deriveSentiment, deriveSentimentByModel } from "@/components/dashboard/sentiment-derive";
import { ANSWERS, type Answer } from "@/lib/dashboard/content";
import { MODELS } from "@/lib/dashboard/data";

const mk = (id: string, promptId: string, sentiment: Answer["sentiment"]): Answer => ({
  ...ANSWERS[0], id, promptId, prompt: `Prompt ${promptId}`, sentiment,
});

describe("deriveSentiment", () => {
  it("returns zeros and no rows for an empty list", () => {
    const d = deriveSentiment([]);
    expect(d.total).toBe(0);
    expect(d.score).toBeNull();
    expect(d.counts).toEqual({ positive: 0, mixed: 0, neutral: 0, negative: 0 });
    expect(d.byPrompt).toEqual([]);
  });

  it("counts mixed sentiments and scores positive 100, neutral and mixed 50, negative 0", () => {
    const d = deriveSentiment([
      mk("1", "p1", "positive"), mk("2", "p1", "negative"),
      mk("3", "p2", "mixed"), mk("4", "p2", "neutral"), mk("5", "p2", "positive"),
    ]);
    expect(d.counts).toEqual({ positive: 2, mixed: 1, neutral: 1, negative: 1 });
    expect(d.total).toBe(5);
    expect(d.score).toBe(60);
    expect(d.byPrompt).toEqual([
      { promptId: "p1", prompt: "Prompt p1", score: 50, mentions: 2 },
      { promptId: "p2", prompt: "Prompt p2", score: 67, mentions: 3 },
    ]);
  });
});

describe("deriveSentimentByModel", () => {
  const withModel = (id: string, model: Answer["model"], sentiment: Answer["sentiment"]): Answer => ({
    ...mk(id, "p1", sentiment), model,
  });

  it("returns one row per known model, null score and zero answers when a model has none", () => {
    const rows = deriveSentimentByModel([]);
    expect(rows.map((r) => r.model)).toEqual(MODELS.map((m) => m.id));
    expect(rows.every((r) => r.score === null && r.total === 0)).toBe(true);
  });

  it("scores each model from its own answers only", () => {
    const rows = deriveSentimentByModel([
      withModel("1", "chatgpt", "positive"), withModel("2", "chatgpt", "negative"), withModel("3", "chatgpt", "positive"),
      withModel("4", "claude", "mixed"),
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.model, r]));
    expect(by.chatgpt).toMatchObject({ label: "ChatGPT", total: 3, score: 67 });
    expect(by.claude).toMatchObject({ total: 1, score: 50 });
    expect(by.gemini).toMatchObject({ total: 0, score: null });
  });
});
