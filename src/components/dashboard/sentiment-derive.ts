import type { Answer } from "@/lib/dashboard/content";
import { MODELS, type ModelId } from "@/lib/dashboard/data";

export type Side = Answer["sentiment"];
const WEIGHT: Record<Side, number> = { positive: 100, neutral: 50, mixed: 50, negative: 0 };

export type SentimentDerived = {
  counts: Record<Side, number>;
  total: number;
  /** 0 to 100, or null when there are no answers. */
  score: number | null;
  byPrompt: { promptId: string; prompt: string; score: number; mentions: number }[];
};

export type ModelSentiment = { model: ModelId; label: string; total: number; score: number | null };

/** One row per known model, same scoring as deriveSentiment. Score is null when the model has no answers. */
export function deriveSentimentByModel(answers: Answer[]): ModelSentiment[] {
  return MODELS.map(({ id, label }) => {
    const own = answers.filter((a) => a.model === id);
    const sum = own.reduce((s, a) => s + WEIGHT[a.sentiment], 0);
    return { model: id, label, total: own.length, score: own.length ? Math.round(sum / own.length) : null };
  });
}

/** Counts, score and per-prompt rows from the answers passed in. Positive 100, neutral and mixed 50, negative 0. */
export function deriveSentiment(answers: Answer[]): SentimentDerived {
  const counts: Record<Side, number> = { positive: 0, mixed: 0, neutral: 0, negative: 0 };
  const groups = new Map<string, { prompt: string; sum: number; n: number }>();
  let sum = 0;
  for (const a of answers) {
    counts[a.sentiment] += 1;
    sum += WEIGHT[a.sentiment];
    const g = groups.get(a.promptId) ?? { prompt: a.prompt, sum: 0, n: 0 };
    g.sum += WEIGHT[a.sentiment];
    g.n += 1;
    groups.set(a.promptId, g);
  }
  const total = answers.length;
  return {
    counts,
    total,
    score: total ? Math.round(sum / total) : null,
    byPrompt: [...groups].map(([promptId, g]) => ({
      promptId, prompt: g.prompt, score: Math.round(g.sum / g.n), mentions: g.n,
    })),
  };
}
