import { sameSpace, type EmbedSpace } from "../ledger/space";
import type { ExampleIndex } from "./examples";
import type { RouteId } from "./keywords";

/** PROVISIONAL defaults (evals/router-bars.json): set on the synthetic fixtures only, to be re-set on the real embedder. */
export const NEAREST_DEFAULTS = { minSim: 0.55, margin: 0.04 } as const;
export type NearestOpts = { minSim: number; margin: number };

function cosine(a: number[], b: number[]): number {
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { dot += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}

/**
 * Stage 2: the label of the closest example, when it is at least `minSim` and beats the best example of any other label by `margin`.
 * Null (go to stage 3) when the ask was embedded in another space or at another size, the index is empty, the best match is too far,
 * or two labels are too close to call. "none" is a label like any other: a clear "none" neighbour means nothing fits.
 */
export function nearestWidget(q: number[], qSpace: EmbedSpace, idx: ExampleIndex, opts: NearestOpts): RouteId | null {
  if (!sameSpace(qSpace, idx.space) || q.length !== idx.space.dims || idx.items.length === 0) return null;
  const best = new Map<RouteId, number>();
  for (const it of idx.items) {
    const s = cosine(q, it.vector);
    if (s > (best.get(it.widgetId) ?? -Infinity)) best.set(it.widgetId, s);
  }
  const ranked = [...best.entries()].sort((a, b) => b[1] - a[1]);
  const [top, second] = ranked;
  if (!top || !(top[1] >= opts.minSim)) return null;
  if (second && top[1] - second[1] < opts.margin) return null;
  return top[0];
}
