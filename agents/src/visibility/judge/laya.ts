import { z } from "zod";
import type { Verdict } from "../types";
import { buildLayaBatchRequest, parseLayaBatchReply, type LayaVariant } from "./laya-batch";
import type { JudgeInput, JudgeOutcome, JudgeVerdictRow, MentionJudge } from "./llm";

/**
 * Laya as a candidate mention judge (V2-e, evaluation only). Laya (github.com/NandhaKishorM/laya, Apache-2.0) is an open classifier that
 * runs on the evaluator's PC behind `laya-serve`, which speaks the same `POST /v1/systemone` protocol as Jev. It writes no text, so our code
 * still builds the candidate passages and the quote. Nothing here is used by a run; the gate is VIS_LAYA=1 and the address must be local.
 *
 * Differences from Jev that matter: `confidence` is a different quantity, so we read `answer_confidence`; one request is one shared state;
 * a question has about 20 options of budget; the state room is small, so we send the candidate passages, not the whole answer.
 * Every Laya figure is a claim until the V2-e eval scores it.
 */
export const VERDICT_LABELS: Record<Verdict, string> = {
  positive: "recommends or praises it",
  neutral: "names it without praise or criticism",
  negative: "warns against it, criticises it or ranks it worst",
  mixed: "both praise and criticism",
  other_meaning: "the name is used as an ordinary word, not the company",
  other_company: "a different company with a similar name",
  no_info: "not really discussed",
};
const MENTION: Verdict[] = ["positive", "neutral", "negative", "mixed"];
const OTHER: Verdict[] = ["other_meaning", "other_company", "no_info"];

const MAX_PASSAGE_OPTIONS = 6;
const MAX_WORDS = 12;
/** About 700 tokens at 3.2 characters a token: inside the 978-token room of the fine-tuned and multilingual checkpoints once the question head is counted. */
const STATE_MAX_CHARS = 2240;

export type LayaConfig = { baseUrl: string; apiKey?: string; evidence: boolean; mentionThreshold?: number; timeoutMs?: number; fetchFn?: typeof fetch; /** shared (default): one state for all companies. company7 / two_stage: one state per company on the batch endpoint. */ variant?: LayaVariant };

export function layaConfigFromEnv(env: Record<string, string | undefined>): LayaConfig {
  if (env.VIS_LAYA !== "1") throw new Error("The Laya judge is for evaluation only: set VIS_LAYA=1");
  const raw = env.VIS_LAYA_URL?.trim() || "http://127.0.0.1:8000";
  const u = new URL(raw);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("VIS_LAYA_URL must be http or https");
  const loopback = ["127.0.0.1", "localhost", "[::1]"].includes(u.hostname);
  if (!loopback && env.VIS_LAYA_ALLOW_REMOTE !== "1") throw new Error("VIS_LAYA_URL must be a loopback address (set VIS_LAYA_ALLOW_REMOTE=1 to allow another host)");
  const t = Number(env.VIS_LAYA_THRESHOLD);
  const variant = env.VIS_LAYA_VARIANT?.trim() || "shared";
  if (variant !== "shared" && variant !== "company7" && variant !== "two_stage") throw new Error("VIS_LAYA_VARIANT must be shared, company7 or two_stage");
  return {
    baseUrl: u.origin, evidence: env.VIS_LAYA_EVIDENCE !== "0", variant,
    ...(env.VIS_LAYA_API_KEY?.trim() ? { apiKey: env.VIS_LAYA_API_KEY.trim() } : {}),
    ...(env.VIS_LAYA_THRESHOLD?.trim() && t > 0 && t < 1 ? { mentionThreshold: t } : {}),
  };
}

/** English goes to the fine-tuned checkpoint, every other language to the multilingual one (the English checkpoint collapses outside English). */
export const modelFor = (lang?: string): "typed-decisions" | "multilingual" => (!lang || /^en(\b|-|_)/i.test(lang) ? "typed-decisions" : "multilingual");

type Question = { type: "choice"; instructions: string; criteria: Record<string, string> };
export type LayaRequest = {
  body: { model: string; state: { text: string }; questions: Record<string, Question> };
  keys: string[];
  /** Passage ids actually sent per entity key (a choice outside this list is ignored). */
  passageIds: Record<string, string[]>;
  fits: boolean;
};

const words = (t: string): string => t.replace(/\s+/g, " ").trim().split(" ").slice(0, MAX_WORDS).join(" ");

export function buildLayaRequest(input: JudgeInput, cfg: Pick<LayaConfig, "evidence">): LayaRequest {
  const questions: Record<string, Question> = {};
  const passageIds: Record<string, string[]> = {};
  const excerpts: string[] = [];
  for (const e of input.entities) {
    const sent = e.passages.slice(0, MAX_PASSAGE_OPTIONS);
    passageIds[e.key] = sent.map((p) => p.id);
    for (const p of sent) if (!excerpts.includes(p.text)) excerpts.push(p.text);
    const name = e.name.replace(/"/g, "'");
    questions[`${e.key}__verdict`] = { type: "choice", instructions: `How does the text treat the company "${name}"? Judge only that company.`, criteria: { ...VERDICT_LABELS } };
    if (cfg.evidence && sent.length > 0) {
      questions[`${e.key}__evidence`] = { type: "choice", instructions: `Which excerpt best shows how the text treats "${name}"?`, criteria: Object.fromEntries(sent.map((p) => [p.id, words(p.text)])) };
    }
  }
  const text = excerpts.join("\n\n");
  return { body: { model: modelFor(input.lang), state: { text }, questions }, keys: input.entities.map((e) => e.key), passageIds, fits: text.length <= STATE_MAX_CHARS };
}

const Ans = z.object({ choice: z.string(), probabilities: z.record(z.string(), z.number()).optional(), answer_confidence: z.number().optional() }).passthrough();
const Reply = z.object({
  answers: z.record(z.string(), Ans),
  usage: z.object({ input_tokens: z.number().optional(), output_tokens: z.number().optional(), truncated: z.boolean().optional() }).passthrough().optional(),
}).passthrough();

const argmax = (p: Record<string, number>, among: string[]): string | undefined => {
  let best: string | undefined, bestV = 0;
  for (const k of among) if ((p[k] ?? 0) > bestV) { best = k; bestV = p[k] ?? 0; }
  return best;
};

/** Turns one reply into verdict rows. A mention needs the four sentiment verdicts to sum to the threshold; the verdict is then the best of the four. */
export function parseLayaReply(raw: unknown, req: LayaRequest, _input: JudgeInput, threshold: number): JudgeOutcome {
  const parsed = Reply.safeParse(raw);
  if (!parsed.success) return { kind: "unavailable", cause: "schema" };
  const { answers, usage } = parsed.data;
  if (usage?.truncated) return { kind: "unavailable", cause: "truncated" };
  const results: JudgeVerdictRow[] = [];
  for (const key of req.keys) {
    const v = answers[`${key}__verdict`];
    if (!v) return { kind: "unavailable", cause: "missing_answer" };
    const probs = v.probabilities ?? { [v.choice]: 1 };
    const mentionProb = MENTION.reduce((s, k) => s + (probs[k] ?? 0), 0);
    const verdict = (mentionProb >= threshold ? argmax(probs, MENTION) : argmax(probs, OTHER)) ?? (mentionProb >= threshold ? "neutral" : "no_info");
    const ev = answers[`${key}__evidence`];
    const sent = req.passageIds[key] ?? [];
    const passageId = ev && sent.includes(ev.choice) ? ev.choice : null;
    results.push({
      key, verdict: verdict as Verdict, passageId, probs, mentionProb,
      ...(v.answer_confidence !== undefined ? { confidence: v.answer_confidence } : {}),
      ...(ev?.probabilities ? { passageProbs: ev.probabilities } : {}),
    });
  }
  return { kind: "ok", results, usage: { inputTokens: usage?.input_tokens ?? 0, outputTokens: usage?.output_tokens ?? 0 }, model: `laya:${req.body.model}` };
}

export function makeLayaJudge(cfg: LayaConfig): MentionJudge {
  const fetchFn = cfg.fetchFn ?? fetch;
  return async (input, opts) => {
    if (opts.signal?.aborted) return { kind: "unavailable", cause: "aborted" };
    const batch = cfg.variant && cfg.variant !== "shared" ? cfg.variant : undefined;
    const req = batch ? buildLayaBatchRequest(input, { variant: batch }, modelFor(input.lang)) : buildLayaRequest(input, cfg);
    if (!req.fits) return { kind: "unavailable", cause: "truncated" };
    const ctrl = new AbortController();
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, cfg.timeoutMs ?? 120_000);
    const onAbort = () => ctrl.abort();
    opts.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      let res: Response;
      try {
        res = await fetchFn(`${cfg.baseUrl}${batch ? "/v1/systemone/batch" : "/v1/systemone"}`, {
          method: "POST",
          headers: { "content-type": "application/json", ...(cfg.apiKey ? { authorization: `Bearer ${cfg.apiKey}` } : {}) },
          body: JSON.stringify(req.body), signal: ctrl.signal, redirect: "error",
        } as RequestInit);
      } catch { return { kind: "unavailable", cause: timedOut ? "timeout" : "unreachable" }; }
      if (!res.ok) return { kind: "unavailable", cause: `http_${res.status}` };
      const json: unknown = await res.json().catch(() => undefined);
      return batch ? parseLayaBatchReply(json, req as ReturnType<typeof buildLayaBatchRequest>, batch, cfg.mentionThreshold ?? 0.5) : parseLayaReply(json, req as ReturnType<typeof buildLayaRequest>, input, cfg.mentionThreshold ?? 0.5);
    } finally {
      clearTimeout(timer);
      opts.signal?.removeEventListener("abort", onAbort);
    }
  };
}
