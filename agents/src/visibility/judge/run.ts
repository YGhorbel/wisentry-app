import { cleanAnswer } from "./clean";
import { findCandidates } from "./prepass";
import type { MentionJudge } from "./llm";
import type { VisStore } from "../store";
import { isMention, type MentionRow } from "../types";

const MAX_QUOTE = 2000;
export type JudgeRunDeps = { store: VisStore; judge: MentionJudge; judgeVersion: string; judgeModel: string; judgeKind: "llm" | "jev"; signal?: AbortSignal };
export type JudgeRunResult = { judged: number; unjudged: number; counts: Record<string, number> };

/**
 * Judges one run's pending answers. For each answer every enabled tracked entity gets a mention row (the same denominator for all of them).
 * Entities the answer does not name get "no_info" without a model call. The quote is the original answer text of the chosen passage, cut by code.
 * Anything the judge returns that does not check out leaves the whole answer "unjudged": it counts in no metric, and no substitute verdict is made.
 */
export async function judgeAnswers(deps: JudgeRunDeps, projectId: string, runId: string): Promise<JudgeRunResult> {
  const entities = (await deps.store.listEntities(projectId)).filter((e) => e.enabled);
  const langs = new Map((await deps.store.listPrompts(projectId)).map((p) => [p.id, p.language]));
  const out: JudgeRunResult = { judged: 0, unjudged: 0, counts: {} };
  const bump = (k: string, n = 1) => { out.counts[k] = (out.counts[k] ?? 0) + n; };
  const unjudged = async (id: string, reason: string) => { await deps.store.markJudged(projectId, id, "unjudged"); out.unjudged++; bump(reason); };

  for (const a of await deps.store.pendingAnswers(projectId, runId)) {
    if (deps.signal?.aborted) break;
    const { clean, toOriginal } = cleanAnswer(a.text);
    const cands = findCandidates(clean, entities);
    const byId = new Map(cands.map((c) => [c.entityId, c]));
    const rowBase = { projectId, answerId: a.id, judgeVersion: deps.judgeVersion, judgeKind: deps.judgeKind, judgeModel: deps.judgeModel } as const;
    const rows: MentionRow[] = [];
    for (const e of entities) if (!byId.has(e.id)) { rows.push({ ...rowBase, entityId: e.id, verdict: "no_info", mentioned: false }); bump("no_candidate"); }

    if (cands.length > 0) {
      const keyed = cands.map((c, i) => ({ c, key: `e${i + 1}`, name: entities.find((e) => e.id === c.entityId)?.name ?? "" }));
      const res = await deps.judge(
        { answerText: clean, ...(langs.get(a.promptId) ? { lang: langs.get(a.promptId) } : {}), entities: keyed.map((k) => ({ key: k.key, name: k.name, passages: k.c.passages.map((p) => ({ id: p.id, text: clean.slice(p.start, p.end) })) })) },
        { ...(deps.signal ? { signal: deps.signal } : {}) },
      );
      if (res.kind !== "ok") { await unjudged(a.id, "judge_unavailable"); continue; }
      const verdicts = new Map(res.results.map((r) => [r.key, r]));
      const judged: { entityId: string; firstOffset: number; row: MentionRow }[] = [];
      let bad: string | undefined;
      for (const k of keyed) {
        const v = verdicts.get(k.key);
        if (!v) { bad = "judge_unavailable"; break; }
        const mention = isMention(v.verdict);
        let quote: Pick<MentionRow, "quote" | "quoteStart" | "quoteEnd"> = {};
        if (mention) {
          const passage = v.passageId === null ? k.c.passages[0] : k.c.passages.find((p) => p.id === v.passageId);
          if (!passage) { bad = "judge_foreign_passage"; break; }
          const start = toOriginal(passage.start);
          const end = Math.min(toOriginal(passage.end - 1) + 1, start + MAX_QUOTE);
          quote = { quote: a.text.slice(start, end), quoteStart: start, quoteEnd: end };
        }
        judged.push({ entityId: k.c.entityId, firstOffset: k.c.firstOffset, row: { ...rowBase, entityId: k.c.entityId, verdict: v.verdict, mentioned: mention, ...quote, ...(v.confidence !== undefined ? { confidence: v.confidence } : {}) } });
      }
      if (bad) { await unjudged(a.id, bad); continue; }
      // Position: rank by first-mention offset among the tracked entities judged as mentioned (1 = named first).
      judged.filter((j) => j.row.mentioned).sort((x, y) => x.firstOffset - y.firstOffset).forEach((j, i) => { j.row.position = i + 1; });
      rows.push(...judged.map((j) => j.row));
    }
    await deps.store.writeMentions(rows);
    await deps.store.markJudged(projectId, a.id, "judged", deps.judgeVersion);
    out.judged++;
  }
  return out;
}
