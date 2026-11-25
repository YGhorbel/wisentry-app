import { embedPending, type Embedder } from "../ledger/embed";
import { localSimSetting, localSpecOf } from "../ledger/local-embed";
import type { EmbedSpace } from "../ledger/space";
import type { LedgerStore } from "../ledger/store";
import type { Budget } from "../listener/budget";

/**
 * I01 Theme Clusterer, the code part. Mutual k-nearest-neighbour graph over stored vectors (the store compares a row with the others
 * by its own vector; nothing is sent to a model and nothing is re-embedded), connected components, a minimum size.
 * A guess for Cohere Embed v4: cosine 0.60 (D12 measured 0.645 for the weakest same-meaning pair against 0.551 for the strongest different one).
 */
export const CLUSTER_DEFAULTS = { k: 5, minSim: 0.6, minSize: 3, maxClusters: 8 } as const;
export type ClusterOpts = { k?: number; minSim?: number; minSize?: number; maxClusters?: number };
/** The store compares with the whole project; candidates are picked from the nearest rows. */
const NEIGHBOUR_FETCH = 100;

/** In a local embedder's space the threshold is LOCAL_EMBED_MIN_SIM (its default, or required when it has none) (validated, throws on a bad value); otherwise INSIGHT_CLUSTER_MIN_SIM. */
export function minSimFromEnv(env: Record<string, string | undefined> = process.env, space?: EmbedSpace): number {
  const spec = localSpecOf(space);
  if (spec) return localSimSetting("minSim", env, spec);
  const n = Number(env.INSIGHT_CLUSTER_MIN_SIM);
  return env.INSIGHT_CLUSTER_MIN_SIM?.trim() && Number.isFinite(n) && n > 0 && n < 1 ? n : CLUSTER_DEFAULTS.minSim;
}

export async function clusterEvidence(
  ledger: Pick<LedgerStore, "nearestToEvidence">,
  projectId: string,
  ids: string[],
  opts: ClusterOpts = {},
): Promise<{ clusters: string[][]; unclustered: number }> {
  const { k, minSim, minSize, maxClusters } = { ...CLUSTER_DEFAULTS, ...opts };
  const nodes = [...new Set(ids)].sort();
  const inSet = new Set(nodes);
  const top = new Map<string, Set<string>>();
  for (const id of nodes) {
    const near = await ledger.nearestToEvidence(projectId, id, NEIGHBOUR_FETCH);
    top.set(id, new Set(near.filter((n) => inSet.has(n.id) && n.score >= minSim).slice(0, k).map((n) => n.id)));
  }
  const parent = new Map(nodes.map((n) => [n, n]));
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r) r = parent.get(r)!; parent.set(x, r); return r; };
  for (const a of nodes) for (const b of top.get(a)!) if (a < b && top.get(b)?.has(a)) {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const groups = new Map<string, string[]>();
  for (const n of nodes) { const r = find(n); groups.set(r, [...(groups.get(r) ?? []), n]); }
  const clusters = [...groups.values()].filter((g) => g.length >= minSize).sort((x, y) => y.length - x.length || (x[0] < y[0] ? -1 : 1)).slice(0, maxClusters);
  return { clusters, unclustered: nodes.length - clusters.reduce((n, c) => n + c.length, 0) };
}

export type EmbedDeps = { ledger: LedgerStore; embedder?: Embedder; budget: Budget };
export type PrepareResult = { embedded: number; skipped: boolean; reason?: "no_embedder" | "budget" };

/**
 * Embeds this project's pending evidence, within what is left of the run's embedding allowance. No embedder or no allowance
 * means skipped with a reason (callers then do not cluster). A failing embedder throws: the run decides what that means.
 * The pending list is the project's oldest rows first, so on a very large backlog the rows of this run may wait.
 */
export async function prepareEmbeddings(deps: EmbedDeps, projectId: string): Promise<PrepareResult> {
  const remaining = deps.budget.caps.maxEmbedTexts - deps.budget.spent().embedTexts;
  const pending = await deps.ledger.pendingEmbeddings(1000, projectId, deps.embedder?.space); // in the embedder's own space: rows of another space are re-embedded
  if (pending.length === 0) return { embedded: 0, skipped: false };
  if (!deps.embedder) return { embedded: 0, skipped: true, reason: "no_embedder" };
  const n = Math.min(pending.length, Math.max(0, remaining));
  if (n === 0 || !deps.budget.quote("embed", { n })) return { embedded: 0, skipped: true, reason: "budget" };
  try {
    const r = await embedPending(deps.ledger, deps.embedder, { projectId, limit: n });
    return { embedded: r.embedded, skipped: false };
  } finally {
    deps.budget.spend("embed", { n }); // an upper bound when a batch fails halfway
  }
}
