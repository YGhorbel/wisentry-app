import { wilson } from "../listener/stats";
import { cosine, meanVector } from "./themes";

/**
 * Step J-a calibration: how close must an item be to a theme's centre to join it? Pure scoring over vectors; `scripts/eval-monitor-theme.ts` embeds
 * the synthetic golden niches with the real model and calls this. The bars below were set on 2026-11-16, BEFORE any run, and are not tuned afterwards.
 *
 * Samples: an item is scored against the centre of its own group with the item left out ("same topic": should join), and against the centre of every
 * other group of its niche, and the niche's decoy and noise items against every centre ("other topic": should not join).
 * A leave-one-out centre holds one member fewer than a real theme's, so this is a little harder than real use.
 */
export const CALIBRATION_BARS = { recall: 0.9, falseJoin: 0.02, minSameSamples: 60 } as const;
export const CANDIDATES = [0.5, 0.55, 0.6, 0.65, 0.7, 0.75, 0.8, 0.85] as const;
export type GroupVectors = { niche: string; name: string; vectors: number[][] };
export type Samples = { same: number[]; other: number[] };

export function collectSamples(all: GroupVectors[], strays: Array<{ niche: string; vector: number[] }>): Samples {
  const same: number[] = [], other: number[] = [];
  const groups = all.filter((g) => g.vectors.length >= 3); // a theme starts at three items; a smaller group says little
  for (const g of groups) {
    for (let i = 0; i < g.vectors.length; i++) same.push(cosine(g.vectors[i]!, meanVector(g.vectors.filter((_, j) => j !== i))));
  }
  for (const g of groups) {
    const centre = meanVector(g.vectors);
    for (const o of groups) if (o !== g && o.niche === g.niche) for (const v of o.vectors) other.push(cosine(v, centre));
    for (const s of strays) if (s.niche === g.niche) other.push(cosine(s.vector, centre));
  }
  return { same, other };
}

export type ThresholdScore = { threshold: number; recall: number; recallCi: [number, number] | null; falseJoin: number; falseJoinCi: [number, number] | null };
export function scoreThresholds(s: Samples, candidates: readonly number[] = CANDIDATES): ThresholdScore[] {
  return candidates.map((t) => {
    const tp = s.same.filter((x) => x >= t).length, fp = s.other.filter((x) => x >= t).length;
    return { threshold: t, recall: s.same.length ? tp / s.same.length : 0, recallCi: wilson(tp, s.same.length), falseJoin: s.other.length ? fp / s.other.length : 1, falseJoinCi: wilson(fp, s.other.length) };
  });
}

export type Verdict = { chosen?: number; passed: boolean; reason: string };
/** The highest candidate that still lets 90% of same-topic items join; it passes only if few other-topic items join too. Never picks a value by hand. */
export function pickThreshold(scores: ThresholdScore[], nSame: number, bars = CALIBRATION_BARS): Verdict {
  if (nSame < bars.minSameSamples) return { passed: false, reason: `only ${nSame} same-topic samples, the bar is ${bars.minSameSamples}` };
  const ok = scores.filter((x) => x.recall >= bars.recall).sort((a, b) => b.threshold - a.threshold)[0];
  if (!ok) return { passed: false, reason: `no candidate lets ${bars.recall * 100}% of same-topic items join` };
  return ok.falseJoin <= bars.falseJoin
    ? { chosen: ok.threshold, passed: true, reason: `${ok.threshold}: recall ${ok.recall.toFixed(3)}, false joins ${ok.falseJoin.toFixed(3)}` }
    : { chosen: ok.threshold, passed: false, reason: `${ok.threshold} keeps recall ${ok.recall.toFixed(3)} but false joins are ${ok.falseJoin.toFixed(3)}, over the bar ${bars.falseJoin}` };
}

export function percentiles(xs: number[], ps: number[]): Record<string, number> {
  const s = [...xs].sort((a, b) => a - b);
  return Object.fromEntries(ps.map((p) => [`p${Math.round(p * 100)}`, s.length ? +s[Math.min(s.length - 1, Math.floor(p * s.length))]!.toFixed(3) : NaN]));
}
