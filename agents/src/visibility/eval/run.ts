import { judgeAnswers } from "../judge/run";
import type { JudgeInput, JudgeOutcome, MentionJudge } from "../judge/llm";
import { memoryVisStore } from "../store-memory";
import { newAnswerId, newEntityId, newPromptId, type Entity } from "../types";
import { promptHash } from "../seed";
import { expectedPositions, type EvalRow, type Pred } from "./score";
import { effectiveLabels, type SetRow } from "./set";
import { evalProvenance, type EvalProvenance } from "../../evals/free-label";

/**
 * Runs a mention judge over the labelled set through the real pipeline (clean, pre-pass, judge, quote and position by code),
 * one answer at a time, and returns one EvalRow per answer × tracked entity. Nothing leaves memory: no database, no text in the result.
 */
export type EvalRun = {
  rows: EvalRow[]; latenciesMs: number[]; causes: Record<string, number>; judgeCalls: number; inputTokens: number; outputTokens: number;
  /** The judge models that answered, and whether any is free (#205: a free run carries FREE_EVAL_LABEL). */
  models: string[]; provenance: EvalProvenance;
};

const pct = (xs: number[], q: number): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.max(0, Math.ceil(q * s.length) - 1))];
};
export const percentile = pct;

export async function evaluateSet(set: SetRow[], judge: MentionJudge, opts: { limit?: number; onProgress?: (done: number, total: number) => void } = {}): Promise<EvalRun> {
  const out: EvalRun = { rows: [], latenciesMs: [], causes: {}, judgeCalls: 0, inputTokens: 0, outputTokens: 0, models: [], provenance: evalProvenance([]) };
  const rows = set.slice(0, opts.limit ?? set.length);
  for (const [n, row] of rows.entries()) {
    const store = memoryVisStore();
    const p = `eval-${row.id}`;
    const ents = new Map<string, Entity>();
    for (const [i, e] of [row.brand, ...row.competitors].entries()) {
      ents.set(e.name, await store.saveEntity({ id: newEntityId(), projectId: p, kind: i === 0 ? "brand" : "competitor", name: e.name, domains: e.domains, aliases: e.aliases, entityKey: e.name.toLowerCase(), source: "brief", enabled: true }));
    }
    const prompt = await store.savePrompt({ id: newPromptId(), projectId: p, text: `eval ${row.id}`, textHash: promptHash(`eval ${row.id}`), tags: [], systemTags: [], source: "user", enabled: true, language: row.lang });
    const run = (await store.claimRun({ projectId: p, runKey: row.id, triggeredBy: "manual", now: new Date() })) as { runId: string };
    const ans = { id: newAnswerId(), projectId: p, runId: run.runId, promptId: prompt.id, engineId: "eval", surface: "api" as const, modelVersion: "eval", jobKey: row.id, askedAt: new Date(), day: new Date().toISOString().slice(0, 10), status: "ok" as const, text: row.text, textHash: "h", citations: [], sources: [], searchQueries: [], inputTokens: 0, outputTokens: 0, costUsd: 0, judgeStatus: "pending" as const };
    await store.insertAnswer(ans);

    let seen: { input: JudgeInput; outcome: JudgeOutcome } | undefined;
    const recording: MentionJudge = async (input, o) => {
      const t0 = performance.now();
      const outcome = await judge(input, o);
      out.latenciesMs.push(performance.now() - t0);
      out.judgeCalls++;
      if (outcome.kind === "unavailable") out.causes[outcome.cause] = (out.causes[outcome.cause] ?? 0) + 1;
      else {
        out.inputTokens += outcome.usage.inputTokens;
        out.outputTokens += outcome.usage.outputTokens;
        if (!out.models.includes(outcome.model)) out.models.push(outcome.model);
      }
      seen = { input, outcome };
      return outcome;
    };
    await judgeAnswers({ store, judge: recording, judgeVersion: "eval", judgeModel: "eval", judgeKind: "llm" }, p, run.runId);

    const judged = (await store.readAnswers(p, { fromDay: "2000-01-01", limit: 5 }))[0]?.judgeStatus === "judged";
    const mentions = judged ? await store.readMentions(p, [ans.id]) : [];
    const labels = effectiveLabels(row);
    const expected = expectedPositions(row.text, labels);
    for (const [name, e] of ents) {
      const label = labels[name];
      const m = mentions.find((x) => x.entityId === e.id);
      let pred: Pred | undefined;
      if (judged && m) {
        pred = { verdict: m.verdict, mentionProb: m.mentioned ? 1 : 0, ...(m.position !== undefined ? { position: m.position } : {}), ...(m.confidence !== undefined ? { answerConfidence: m.confidence } : {}) };
        const key = seen?.input.entities.find((x) => x.name === name)?.key;
        const res = key && seen?.outcome.kind === "ok" ? seen.outcome.results.find((r) => r.key === key) : undefined;
        const passages = seen?.input.entities.find((x) => x.name === name)?.passages ?? [];
        if (res) {
          if (res.mentionProb !== undefined) pred.mentionProb = res.mentionProb;
          if (res.probs) pred.probs = res.probs;
          if (res.confidence !== undefined) pred.answerConfidence = res.confidence;
          const chosen = passages.find((x) => x.id === res.passageId) ?? passages[0];
          if (chosen) pred.chosen = chosen.text;
        }
        if (passages[0]) pred.first = passages[0].text;
      }
      out.rows.push({ id: row.id, block: row.block, kase: row.case, lang: row.lang, entity: name, label, pred, ...(expected[name] !== undefined ? { expectedPosition: expected[name] } : {}) });
    }
    opts.onProgress?.(n + 1, rows.length);
  }
  return { ...out, provenance: evalProvenance(out.models) };
}
