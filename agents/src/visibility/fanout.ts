import { windows } from "./citations";
import { findEngine } from "./engines";
import type { AnswerRow, Prompt } from "./types";

/**
 * V3-b: query fan-out. When an engine searches the web to answer a prompt, it runs its own queries. Those are stored per answer
 * (`searchQueries`); here they are counted. Pure functions, no model. An engine that does not report its queries shows up as "unknown", not as zero.
 */

// English function words only. Words in other languages are never flagged as stop words, so they are counted like any other term.
const STOP = new Set("a an and are as at be by can do does for from has have how i in is it its me my of on or our should so than that the their there these they this to us was we what when where which who why will with you your vs".split(" "));
export const isStopWord = (w: string): boolean => STOP.has(w);

export const tokens = (s: string): string[] => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []).filter((t) => t.length >= 2 || /^\p{N}$/u.test(t));
const normalizeQuery = (q: string): string => q.trim().replace(/\s+/g, " ").toLowerCase().slice(0, 300);

export type FanoutVariation = { query: string; count: number };
export type FanoutPromptRow = { id: string; text: string; queries: number; avg: number; fanoutRuns: number; variations: FanoutVariation[] };
export type FanoutTopQuery = { query: string; prompts: number; runs: number; promptRefs: { promptId: string; promptValue: string; runs: number }[] };
export type FanoutWord = { word: string; count: number; sharePct: number; isStop: boolean };
export type FanoutRollup = {
  window: { from: string; to: string; days: number };
  stats: { totalRuns: number; fanoutRuns: number; avgQueriesPerFanoutRun: number; byModel: { model: string; engineId: string; fanoutRuns: number; unknown: number }[] };
  prompts: FanoutPromptRow[];
  topQueries: FanoutTopQuery[];
  terms: { term: string; count: number }[];
  wordChanges: { added: FanoutWord[]; preserved: FanoutWord[]; dropped: FanoutWord[] };
};

const round1 = (n: number): number => Math.round(n * 10) / 10;
const bump = <K>(m: Map<K, number>, k: K, by = 1): void => { m.set(k, (m.get(k) ?? 0) + by); };

/**
 * Fan-out for the window of `rangeDays` days ending on `today`.
 * - A fan-out run is an ok answer with at least one stored query; `unknown` counts ok answers of the engine with none.
 * - Word changes compare the words of a prompt with the words of the queries the engine ran for it: added = in a query but not in the prompt,
 *   preserved = in both, dropped = in the prompt but in none of that answer's queries. `sharePct` is the share of fan-out runs where it happened.
 */
export function fanoutRollup(answers: AnswerRow[], prompts: Prompt[], opts: { today: string; rangeDays: number; top?: number }): FanoutRollup {
  const { from } = windows(opts.today, opts.rangeDays);
  const top = opts.top ?? 20;
  const promptText = new Map(prompts.map((p) => [p.id, p.text]));
  const current = answers.filter((a) => a.status === "ok" && a.day >= from && a.day <= opts.today);

  const byEngine = new Map<string, { fanoutRuns: number; unknown: number }>();
  const perPrompt = new Map<string, { fanoutRuns: number; queries: number; variations: Map<string, number> }>();
  const perQuery = new Map<string, { runs: number; prompts: Map<string, number> }>();
  const termCounts = new Map<string, number>();
  const added = new Map<string, number>();
  const preserved = new Map<string, number>();
  const dropped = new Map<string, number>();
  let fanoutRuns = 0;
  let queryTotal = 0;

  for (const a of current) {
    const eng = byEngine.get(a.engineId) ?? { fanoutRuns: 0, unknown: 0 };
    byEngine.set(a.engineId, eng);
    const queries = [...new Set(a.searchQueries.map(normalizeQuery).filter(Boolean))]; // a query repeated inside one answer is one query
    if (queries.length === 0) { eng.unknown++; continue; }
    eng.fanoutRuns++;
    fanoutRuns++;
    queryTotal += queries.length;

    const pp = perPrompt.get(a.promptId) ?? { fanoutRuns: 0, queries: 0, variations: new Map<string, number>() };
    pp.fanoutRuns++;
    pp.queries += queries.length;
    perPrompt.set(a.promptId, pp);

    const promptWords = new Set(tokens(promptText.get(a.promptId) ?? ""));
    const queryWords = new Set<string>();
    for (const q of queries) {
      bump(pp.variations, q);
      const pq = perQuery.get(q) ?? { runs: 0, prompts: new Map<string, number>() };
      pq.runs++;
      bump(pq.prompts, a.promptId);
      perQuery.set(q, pq);
      for (const t of tokens(q)) { queryWords.add(t); if (!isStopWord(t)) bump(termCounts, t); }
    }
    for (const w of queryWords) bump(promptWords.has(w) ? preserved : added, w);
    for (const w of promptWords) if (!queryWords.has(w)) bump(dropped, w);
  }

  const words = (m: Map<string, number>): FanoutWord[] =>
    [...m.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 10)
      .map(([word, count]) => ({ word, count, sharePct: fanoutRuns ? Math.round((count / fanoutRuns) * 100) : 0, isStop: isStopWord(word) }));

  return {
    window: { from, to: opts.today, days: opts.rangeDays },
    stats: {
      totalRuns: current.length, fanoutRuns, avgQueriesPerFanoutRun: fanoutRuns ? round1(queryTotal / fanoutRuns) : 0,
      byModel: [...byEngine.entries()].map(([engineId, e]) => ({ model: findEngine(engineId)?.label ?? engineId, engineId, ...e })).sort((x, y) => x.engineId.localeCompare(y.engineId)),
    },
    prompts: [...perPrompt.entries()]
      .map(([id, p]) => ({
        id, text: promptText.get(id) ?? "", queries: p.variations.size, avg: round1(p.queries / p.fanoutRuns), fanoutRuns: p.fanoutRuns,
        variations: [...p.variations.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 10).map(([query, count]) => ({ query, count })),
      }))
      .sort((x, y) => y.fanoutRuns - x.fanoutRuns || x.id.localeCompare(y.id)),
    topQueries: [...perQuery.entries()]
      .map(([query, q]) => ({
        query, prompts: q.prompts.size, runs: q.runs,
        promptRefs: [...q.prompts.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).map(([promptId, runs]) => ({ promptId, promptValue: promptText.get(promptId) ?? "", runs })),
      }))
      .sort((x, y) => y.runs - x.runs || x.query.localeCompare(y.query)).slice(0, top),
    terms: [...termCounts.entries()].sort((x, y) => y[1] - x[1] || x[0].localeCompare(y[0])).slice(0, 30).map(([term, count]) => ({ term, count })),
    wordChanges: { added: words(added), preserved: words(preserved), dropped: words(dropped) },
  };
}

