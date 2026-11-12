import { wilson } from "../../listener/stats";
import { isMention, type Verdict } from "../types";

/** Scores a mention judge against labels. Rows the judge left unjudged count in coverage only; no metric uses them. */
export type Label = { verdict: Verdict; hint?: string };
export type Pred = {
  verdict: Verdict;
  /** Summed probability of the four sentiment verdicts, when the predictor returns probabilities. */
  mentionProb?: number; probs?: Record<string, number>;
  /** Text of the passage the judge chose, and of the entity's first passage (the plain rule). */
  chosen?: string; first?: string;
  position?: number; answerConfidence?: number;
};
export type EvalRow = { id: string; block: "base" | "hard" | "real"; kase: string; lang: string; entity: string; label: Label; pred: Pred | undefined; expectedPosition?: number };

export type Prop = { k: number; n: number; value: number | null; ci: [number, number] | null };
const prop = (k: number, n: number): Prop => ({ k, n, value: n === 0 ? null : k / n, ci: wilson(k, n) });

const MENTION: Verdict[] = ["positive", "neutral", "negative", "mixed"];
const OTHER: Verdict[] = ["other_meaning", "other_company", "no_info"];
const best = (p: Record<string, number>, among: Verdict[]): Verdict | undefined => {
  let b: Verdict | undefined, v = 0;
  for (const k of among) if ((p[k] ?? 0) > v) { b = k; v = p[k] ?? 0; }
  return b;
};
/** The verdict a threshold gives: the best sentiment verdict when the four sum to at least t, else the best other verdict. */
export function verdictAt(probs: Record<string, number>, t: number): Verdict {
  const m = MENTION.reduce((s, k) => s + (probs[k] ?? 0), 0);
  return (m >= t ? best(probs, MENTION) : best(probs, OTHER)) ?? (m >= t ? "neutral" : "no_info");
}

export function kappa(pairs: [string, string][]): number {
  const n = pairs.length;
  if (n === 0) return 0;
  const a = new Map<string, number>(), b = new Map<string, number>();
  let agree = 0;
  for (const [x, y] of pairs) { a.set(x, (a.get(x) ?? 0) + 1); b.set(y, (b.get(y) ?? 0) + 1); if (x === y) agree++; }
  const po = agree / n;
  let pe = 0;
  for (const [k, c] of a) pe += (c / n) * ((b.get(k) ?? 0) / n);
  return pe >= 1 ? 0 : (po - pe) / (1 - pe);
}

/** Expected calibration error over equal-width bins; null with no points. */
export function ece(points: { p: number; correct: boolean }[], bins = 10): number | null {
  if (points.length === 0) return null;
  let total = 0;
  for (let i = 0; i < bins; i++) {
    const lo = i / bins, hi = (i + 1) / bins;
    const inBin = points.filter((x) => (i === bins - 1 ? x.p >= lo && x.p <= hi : x.p >= lo && x.p < hi));
    if (!inBin.length) continue;
    const acc = inBin.filter((x) => x.correct).length / inBin.length;
    const conf = inBin.reduce((s, x) => s + x.p, 0) / inBin.length;
    total += (inBin.length / points.length) * Math.abs(acc - conf);
  }
  return total;
}

/** Position by first appearance among the entities labelled as mentions (1 = first). */
export function expectedPositions(text: string, labels: Record<string, Label>): Record<string, number> {
  const at = Object.entries(labels).filter(([, l]) => isMention(l.verdict)).map(([n]) => [n, text.toLowerCase().indexOf(n.toLowerCase())] as const).filter(([, i]) => i >= 0).sort((x, y) => x[1] - y[1]);
  return Object.fromEntries(at.map(([n], i) => [n, i + 1]));
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

export type Summary = {
  total: number; judged: number; unjudged: number; coverage: number;
  mention: { tp: number; fp: number; fn: number; tn: number; precision: Prop; recall: Prop; f1: Prop };
  verdict: Prop; kappa: number; sentiment: Prop; passage: Prop; passageBaseline: Prop; position: Prop;
  calibration: { ece: number | null; n: number };
};

export function summarize(rows: EvalRow[], opts: { threshold?: number } = {}): Summary {
  const judged = rows.filter((r) => r.pred !== undefined);
  const predMention = (p: Pred): boolean => (opts.threshold !== undefined && p.mentionProb !== undefined ? p.mentionProb >= opts.threshold : isMention(p.verdict));
  const predVerdict = (p: Pred): Verdict => (opts.threshold !== undefined && p.probs ? verdictAt(p.probs, opts.threshold) : p.verdict);
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of judged) {
    const l = isMention(r.label.verdict), p = predMention(r.pred!);
    if (l && p) tp++; else if (!l && p) fp++; else if (l && !p) fn++; else tn++;
  }
  const correct = judged.filter((r) => predVerdict(r.pred!) === r.label.verdict);
  const both = judged.filter((r) => isMention(r.label.verdict) && predMention(r.pred!));
  const withHint = both.filter((r) => r.label.hint && r.pred!.chosen !== undefined);
  const hit = (text: string | undefined, hint: string) => text !== undefined && norm(text).includes(norm(hint));
  const posRows = both.filter((r) => r.expectedPosition !== undefined && r.pred!.position !== undefined);
  const conf = judged.filter((r) => r.pred!.answerConfidence !== undefined).map((r) => ({ p: r.pred!.answerConfidence!, correct: predVerdict(r.pred!) === r.label.verdict }));
  return {
    total: rows.length, judged: judged.length, unjudged: rows.length - judged.length, coverage: rows.length ? judged.length / rows.length : 0,
    mention: { tp, fp, fn, tn, precision: prop(tp, tp + fp), recall: prop(tp, tp + fn), f1: prop(2 * tp, 2 * tp + fp + fn) },
    verdict: prop(correct.length, judged.length),
    kappa: kappa(judged.map((r): [string, string] => [r.label.verdict, predVerdict(r.pred!)])),
    sentiment: prop(both.filter((r) => predVerdict(r.pred!) === r.label.verdict).length, both.length),
    passage: prop(withHint.filter((r) => hit(r.pred!.chosen, r.label.hint!)).length, withHint.length),
    passageBaseline: prop(withHint.filter((r) => hit(r.pred!.first, r.label.hint!)).length, withHint.length),
    position: prop(posRows.filter((r) => r.pred!.position === r.expectedPosition).length, posRows.length),
    calibration: { ece: ece(conf), n: conf.length },
  };
}
