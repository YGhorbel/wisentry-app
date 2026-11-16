import type { DailyCell } from "../visibility/types";
import type { Thresholds } from "./thresholds";
import { daysBetween } from "./rules";

/**
 * Step J-c: alert rules over the visibility rollups. Pure: they read daily cells and return candidates with the numbers behind them.
 * The window is the same as the dashboard's: the 7 days ending on a day, answers pooled over every engine and prompt. The formula is a copy of
 * `trailingMetric` in `src/lib/dashboard/source/compute.ts` (this package cannot import the web app); `fixtures/monitor/vis-cells.json` is read by a
 * test on each side so the two cannot drift apart.
 */
export const WINDOW_DAYS = 7;
export type EntityRef = { id: string; kind: "brand" | "competitor"; enabled?: boolean };
export type WindowSum = { answers: number; mentioned: number; prompts: number };

const shift = (day: string, back: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);

/** One entity over the 7 days ending on `endDay`. `prompts` counts the distinct prompts with at least one mention. */
export function windowSum(cells: DailyCell[], entityId: string, endDay: string): WindowSum {
  let answers = 0, mentioned = 0;
  const prompts = new Set<string>();
  for (const c of cells) {
    if (c.entityId !== entityId) continue;
    const age = daysBetween(c.day, endDay);
    if (age < 0 || age >= WINDOW_DAYS) continue;
    answers += c.answers; mentioned += c.mentioned;
    if (c.mentioned > 0) prompts.add(c.promptId);
  }
  return { answers, mentioned, prompts: prompts.size };
}
/** Mentions over answers for the window, null when it holds no answers (never 0). */
export const visibilityOf = (w: WindowSum): number | null => (w.answers > 0 ? w.mentioned / w.answers : null);

export type VisCandidate =
  | { rule: "visibility_drop"; subjectId: string; before: { visibility: number; answers: number }; after: { visibility: number; answers: number } }
  | { rule: "competitor_entered"; subjectId: string; before: { mentioned: number; answers: number }; after: { mentioned: number; prompts: number; answers: number } };

/** Candidates for `today`: compares the 7 days ending today with the 7 days ending 7 days earlier. */
export function evaluateVisibility(cells: DailyCell[], entities: EntityRef[], today: string, t: Pick<Thresholds, "visibilityDropPoints" | "visibilityMinAnswers" | "competitorMinMentions" | "competitorMinPrompts">): VisCandidate[] {
  const prior = shift(today, WINDOW_DAYS);
  const out: VisCandidate[] = [];
  const brand = entities.find((e) => e.kind === "brand" && e.enabled !== false);
  if (brand) {
    const now = windowSum(cells, brand.id, today), was = windowSum(cells, brand.id, prior);
    if (now.answers >= t.visibilityMinAnswers && was.answers >= t.visibilityMinAnswers) {
      const a = visibilityOf(now)!, b = visibilityOf(was)!;
      if ((b - a) * 100 >= t.visibilityDropPoints - 1e-9) out.push({ rule: "visibility_drop", subjectId: brand.id, before: { visibility: round(b), answers: was.answers }, after: { visibility: round(a), answers: now.answers } });
    }
  }
  for (const e of entities.filter((x) => x.kind === "competitor" && x.enabled !== false).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const now = windowSum(cells, e.id, today), was = windowSum(cells, e.id, prior);
    // "Had none before" needs a before: a competitor tracked for less than a window has no history to compare with.
    if (was.answers > 0 && was.mentioned === 0 && now.mentioned >= t.competitorMinMentions && now.prompts >= t.competitorMinPrompts) {
      out.push({ rule: "competitor_entered", subjectId: e.id, before: { mentioned: 0, answers: was.answers }, after: { mentioned: now.mentioned, prompts: now.prompts, answers: now.answers } });
    }
  }
  return out;
}
const round = (n: number): number => Math.round(n * 1000) / 1000;
