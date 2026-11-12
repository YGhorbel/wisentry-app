import { z } from "zod";
import type { Verdict } from "../types";
import type { JudgeInput, JudgeOutcome, JudgeVerdictRow } from "./llm";

/**
 * Per-company requests for the Laya evaluation (V2-e follow-up). The first adapter put every company's excerpts in ONE shared state and asked
 * a question per company; Laya's docs say all questions in a request read that whole state, and that one state per record belongs on
 * `/v1/systemone/batch`. These variants send one state per company ({company, excerpt}) and ask questions written about those two fields:
 *   company7  one question, the seven verdicts
 *   two_stage two questions of four options each: is the name a company here (relation), then what is said about it (stance)
 * The passage question is dropped: on the first run it never beat "the first passage", and the run falls back to that rule.
 */
export type LayaVariant = "shared" | "company7" | "two_stage";
export type BatchVariant = Exclude<LayaVariant, "shared">;

const MAX_PASSAGES = 6;
/** Same room as the shared request: about 700 tokens at 3.2 characters a token. */
export const STATE_MAX_CHARS = 2240;
const MENTION: Verdict[] = ["positive", "neutral", "negative", "mixed"];
const OTHER: Verdict[] = ["other_meaning", "other_company", "no_info"];

type Question = { type: "choice"; instructions: string; criteria: Record<string, string> };
const COMPANY7: Question = {
  type: "choice",
  instructions: "What does `excerpt` say about the company named in `company`? Judge only that company.",
  criteria: {
    positive: "the excerpt recommends or praises the company",
    neutral: "the excerpt mentions the company without praise or criticism",
    negative: "the excerpt warns against, criticises or avoids the company",
    mixed: "the excerpt both praises and criticises the company",
    other_meaning: "the name is an ordinary word here, not a company",
    other_company: "the name refers to a different company",
    no_info: "the excerpt does not really discuss the company",
  },
};
const RELATION: Question = {
  type: "choice",
  instructions: "Is `company` discussed as a company in `excerpt`?",
  criteria: {
    company: "the excerpt discusses this company",
    other_meaning: "the name is an ordinary word here, not a company",
    other_company: "the name refers to a different company",
    not_discussed: "the excerpt does not talk about it",
  },
};
const STANCE: Question = {
  type: "choice",
  instructions: "What does `excerpt` say about `company`?",
  criteria: {
    positive: "praises or recommends it",
    neutral: "mentions it without praise or criticism",
    negative: "criticises it or warns against it",
    mixed: "both praise and criticism",
  },
};

export type LayaBatchRequest = {
  body: { model: string; states: { company: string; excerpt: string }[]; questions: Record<string, Question> };
  keys: string[];
  fits: boolean;
};

export function buildLayaBatchRequest(input: JudgeInput, cfg: { variant: BatchVariant }, model: string): LayaBatchRequest {
  const states = input.entities.map((e) => ({ company: e.name, excerpt: e.passages.slice(0, MAX_PASSAGES).map((p) => p.text).join("\n\n") }));
  return {
    body: { model, states, questions: cfg.variant === "company7" ? { verdict: COMPANY7 } : { relation: RELATION, stance: STANCE } },
    keys: input.entities.map((e) => e.key),
    fits: states.every((s) => s.excerpt.length <= STATE_MAX_CHARS),
  };
}

const Ans = z.object({ choice: z.string(), probabilities: z.record(z.string(), z.number()).optional(), answer_confidence: z.number().optional() }).passthrough();
const Usage = z.object({ input_tokens: z.number().optional(), output_tokens: z.number().optional(), truncated: z.boolean().optional() }).passthrough();
const Reply = z.object({
  results: z.array(z.object({ answers: z.record(z.string(), Ans), usage: Usage.optional() }).passthrough()),
  total_usage: Usage.optional(),
}).passthrough();

const best = (p: Record<string, number>, among: Verdict[]): Verdict | undefined => {
  let b: Verdict | undefined, v = 0;
  for (const k of among) if ((p[k] ?? 0) > v) { b = k; v = p[k] ?? 0; }
  return b;
};

/** One verdict row from a company's probabilities: a mention needs the four sentiment verdicts to sum to the threshold. */
function row(key: string, probs: Record<string, number>, mentionProb: number, threshold: number): JudgeVerdictRow {
  const verdict = (mentionProb >= threshold ? best(probs, MENTION) : best(probs, OTHER)) ?? (mentionProb >= threshold ? "neutral" : "no_info");
  return { key, verdict, passageId: null, probs, mentionProb, confidence: probs[verdict] ?? 0 };
}

export function parseLayaBatchReply(raw: unknown, req: LayaBatchRequest, variant: BatchVariant, threshold: number): JudgeOutcome {
  const parsed = Reply.safeParse(raw);
  if (!parsed.success) return { kind: "unavailable", cause: "schema" };
  const { results, total_usage } = parsed.data;
  if (results.some((r) => r.usage?.truncated)) return { kind: "unavailable", cause: "truncated" };
  if (results.length !== req.keys.length) return { kind: "unavailable", cause: "missing_answer" };
  const out: JudgeVerdictRow[] = [];
  for (const [i, key] of req.keys.entries()) {
    const a = results[i].answers;
    if (variant === "company7") {
      const v = a.verdict;
      if (!v) return { kind: "unavailable", cause: "missing_answer" };
      const probs = v.probabilities ?? { [v.choice]: 1 };
      out.push(row(key, probs, MENTION.reduce((s, k) => s + (probs[k] ?? 0), 0), threshold));
    } else {
      const rel = a.relation?.probabilities, st = a.stance?.probabilities;
      if (!rel || !st) return { kind: "unavailable", cause: "missing_answer" };
      const probs: Record<string, number> = {
        positive: (rel.company ?? 0) * (st.positive ?? 0), neutral: (rel.company ?? 0) * (st.neutral ?? 0),
        negative: (rel.company ?? 0) * (st.negative ?? 0), mixed: (rel.company ?? 0) * (st.mixed ?? 0),
        other_meaning: rel.other_meaning ?? 0, other_company: rel.other_company ?? 0, no_info: rel.not_discussed ?? 0,
      };
      out.push(row(key, probs, rel.company ?? 0, threshold));
    }
  }
  const sum = (f: "input_tokens" | "output_tokens") => total_usage?.[f] ?? results.reduce((s, r) => s + (r.usage?.[f] ?? 0), 0);
  return { kind: "ok", results: out, usage: { inputTokens: sum("input_tokens"), outputTokens: sum("output_tokens") }, model: `laya:${req.body.model}:${variant}` };
}
