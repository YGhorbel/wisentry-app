import { createScorer } from "@mastra/core/evals";

const MAX_CHARS = 2000;

export function scoreAnswer(text: string): number {
  const t = text.trim();
  return t.length > 0 && t.length <= MAX_CHARS ? 1 : 0;
}

type Msg = { content?: unknown };

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (content && typeof content === "object" && "content" in content) return textOf((content as { content: unknown }).content);
  return "";
}

/** Deterministic check: the answer is non-empty and short. No judge model involved. */
export const answerShapeScorer = createScorer({
  id: "answer-shape",
  description: "Answer is non-empty and at most 2000 characters",
  type: "agent",
}).generateScore(({ run }) => {
  const out = run.output as Msg[] | string | undefined;
  const text = typeof out === "string" ? out : (out ?? []).map((m) => textOf(m.content)).join(" ");
  return scoreAnswer(text);
});
