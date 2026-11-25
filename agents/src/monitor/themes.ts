import { logFailure } from "../brief/log";
import type { InsightStore } from "../insights/store";
import { CLUSTER_DEFAULTS, clusterEvidence, minSimFromEnv } from "../insights/cluster";
import { localSimSetting, localSpecOf } from "../ledger/local-embed";
import type { EmbedSpace } from "../ledger/space";
import { sameSpace } from "../ledger/space";
import type { LedgerStore } from "../ledger/store";
import type { MemberRow, ThemeStore } from "./store";

/**
 * Step J-a: theme identity across runs. A new item joins the existing theme whose centre is nearest, if it is close enough; the rest are
 * grouped with the same clusterer the insight modes use (I01) and each group becomes a new theme. Vectors are the ones already stored in the
 * ledger: nothing is embedded or sent to a model here, and a theme's name is made by an injected labeller (the existing one).
 * Only vectors and themes of one space (`deps.space`, the run's embedder) are used together: after a switch of embedder, old themes stop growing
 * and new ones form in the new space. Everything is by project id, and the result does not depend on the order the ids come in.
 */
/**
 * `matchSim` was measured on 2026-11-16 with real Cohere Embed v4 vectors on the synthetic golden niches (`npm run eval:monitor-theme`, bars in
 * `calibrate.ts` set before the run): the highest candidate that let at least 90% of same-topic items join was 0.75 (recall 0.965, 95% interval 0.914 to
 * 0.986; no other-topic item joined, 0 of 585). 0.70 would also pass (0.983 and 0.002), 0.80 loses recall (0.878). The groups are invented and short:
 * measure again on real posts before real users. Not measured for the local embedder (arctic-embed-m-v2.0): measure before relying on it.
 */
export const MONITOR_DEFAULTS = { matchSim: 0.75, minSize: CLUSTER_DEFAULTS.minSize, maxClusters: 8, maxPerRun: 300 } as const;

/** In a local embedder's space the threshold is LOCAL_EMBED_MATCH_SIM (its default, or required when it has none) (validated, throws on a bad value); otherwise MONITOR_THEME_MATCH_SIM. */
export function matchSimFromEnv(env: Record<string, string | undefined> = process.env, space?: EmbedSpace): number {
  const spec = localSpecOf(space);
  if (spec) return localSimSetting("matchSim", env, spec);
  const n = Number(env.MONITOR_THEME_MATCH_SIM);
  return env.MONITOR_THEME_MATCH_SIM?.trim() && Number.isFinite(n) && n > 0 && n < 1 ? n : MONITOR_DEFAULTS.matchSim;
}

export type Item = { id: string; day: string; sourceKey: string };

/** The independent-source key of a URL: its host, and for a Reddit-style address the community too. Never a person. */
export function sourceKeyOf(url: string): string {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, "");
    const m = /^\/r\/([^/]+)/i.exec(u.pathname);
    return (m ? `${host}/r/${m[1]!.toLowerCase()}` : host).slice(0, 200) || "unknown";
  } catch { return "unknown"; }
}

/** The day an item counts for: when it was published, else when we fetched it (UTC, YYYY-MM-DD). Unknown ids are left out. */
export async function describeItems(ledger: Pick<LedgerStore, "getEvidence" | "getSources">, projectId: string, ids: string[]): Promise<Item[]> {
  const ev = await ledger.getEvidence(projectId, ids);
  const src = await ledger.getSources(projectId, [...new Set([...ev.values()].map((e) => e.sourceId))]);
  const out: Item[] = [];
  for (const id of [...new Set(ids)].sort()) {
    const e = ev.get(id);
    const s = e && src.get(e.sourceId);
    if (!e || !s) continue;
    out.push({ id, day: (e.publishedAt ?? s.publishedAt ?? s.fetchedAt).slice(0, 10), sourceKey: sourceKeyOf(s.url) });
  }
  return out;
}

export const cosine = (a: number[], b: number[]): number => {
  let d = 0, x = 0, y = 0;
  for (let i = 0; i < a.length; i++) { d += a[i]! * b[i]!; x += a[i]! * a[i]!; y += b[i]! * b[i]!; }
  return x && y ? d / Math.sqrt(x * y) : 0;
};
export function meanVector(vs: number[][]): number[] {
  const out = new Array<number>(vs[0]!.length).fill(0);
  for (const v of vs) for (let i = 0; i < out.length; i++) out[i]! += v[i]!;
  return out.map((x) => x / vs.length);
}

export type ThemeDeps = {
  ledger: Pick<LedgerStore, "getEvidence" | "getSources" | "getVectors" | "nearestToEvidence">;
  themes: ThemeStore;
  /** The space of the run's embedder. Without one no vector is read and every item counts as `noVector`. */
  space?: EmbedSpace;
  /** Names a new theme from its evidence ids. May return nothing or throw: the theme then stays unnamed. */
  label?: (projectId: string, evidenceIds: string[]) => Promise<string | undefined>;
};
export type AssignOpts = { matchSim?: number; clusterMinSim?: number; minSize?: number; maxClusters?: number; maxPerRun?: number };
export type AssignResult = {
  assigned: number; created: number; extended: number;
  /** Counts of items left aside, by reason. */
  alreadyAssigned: number; noVector: number; unmatched: number; deferred: number;
  /** Ids of every theme that got new members or was created, sorted. */
  touched: string[];
};

async function nameTheme(deps: ThemeDeps, projectId: string, themeId: string, ids: string[]): Promise<void> {
  if (!deps.label) return;
  try {
    const label = await deps.label(projectId, ids);
    if (label) await deps.themes.setLabel(projectId, themeId, label);
  } catch (e) { logFailure("monitor.themes.label", e); } // a missing name never blocks the theme
}
const memberOf = (it: Item, sim: number): MemberRow => ({ evidenceId: it.id, day: it.day, sourceKey: it.sourceKey, sim });

/**
 * Puts items into themes. Items already in a theme are skipped, so running it twice on the same ids changes nothing.
 * Matching is against each theme's centre as it was when the call started, so the result does not depend on the order of the ids.
 */
export async function assignToThemes(deps: ThemeDeps, projectId: string, ids: string[], opts: AssignOpts = {}): Promise<AssignResult> {
  // An explicit threshold wins: the env setting is read (and validated) only when the caller gives none.
  const o = { minSize: MONITOR_DEFAULTS.minSize, maxClusters: MONITOR_DEFAULTS.maxClusters, maxPerRun: MONITOR_DEFAULTS.maxPerRun, ...opts,
    matchSim: opts.matchSim ?? matchSimFromEnv(process.env, deps.space), clusterMinSim: opts.clusterMinSim ?? minSimFromEnv(process.env, deps.space) };
  const res: AssignResult = { assigned: 0, created: 0, extended: 0, alreadyAssigned: 0, noVector: 0, unmatched: 0, deferred: 0, touched: [] };
  const wanted = [...new Set(ids)].sort();
  const done = await deps.themes.assignedIds(projectId, wanted);
  res.alreadyAssigned = done.size;
  const todo = wanted.filter((i) => !done.has(i));
  res.deferred = Math.max(0, todo.length - o.maxPerRun);
  const batch = todo.slice(0, o.maxPerRun);
  const items = await describeItems(deps.ledger, projectId, batch);
  const space = deps.space;
  const vectors = space ? await deps.ledger.getVectors(projectId, items.map((i) => i.id), space) : new Map<string, number[]>();
  const usable = items.filter((i) => vectors.has(i.id));
  res.noVector = batch.length - usable.length;
  if (!space || usable.length === 0) { res.unmatched = 0; return res; }

  const active = (await deps.themes.listActive(projectId)).filter((t) => sameSpace(t.space, space));
  const joins = new Map<string, Array<{ item: Item; sim: number }>>();
  const leftover: Item[] = [];
  for (const it of usable) {
    const v = vectors.get(it.id)!;
    let best: { id: string; sim: number } | undefined;
    for (const t of active) {
      const sim = cosine(v, t.centroid);
      if (sim >= o.matchSim && (!best || sim > best.sim || (sim === best.sim && t.id < best.id))) best = { id: t.id, sim };
    }
    if (best) joins.set(best.id, [...(joins.get(best.id) ?? []), { item: it, sim: best.sim }]);
    else leftover.push(it);
  }

  const touched = new Set<string>();
  for (const [themeId, rows] of joins) {
    const t = active.find((x) => x.id === themeId)!;
    const added = rows.map((r) => vectors.get(r.item.id)!);
    // Running mean: the old centre counts as its members, so a long-lived theme moves slowly.
    const sum = t.centroid.map((x, i) => x * t.size + added.reduce((s, v) => s + v[i]!, 0));
    await deps.themes.extendTheme(projectId, themeId, rows.map((r) => memberOf(r.item, r.sim)), sum.map((x) => x / (t.size + added.length)));
    res.assigned += rows.length; res.extended++; touched.add(themeId);
  }

  if (leftover.length >= o.minSize) {
    const { clusters } = await clusterEvidence(deps.ledger, projectId, leftover.map((i) => i.id), { minSim: o.clusterMinSim, minSize: o.minSize, maxClusters: o.maxClusters });
    const byId = new Map(leftover.map((i) => [i.id, i]));
    for (const cluster of clusters) {
      const members = cluster.map((id) => byId.get(id)!);
      const centre = meanVector(cluster.map((id) => vectors.get(id)!));
      const themeId = await deps.themes.createTheme({ projectId, centroid: centre, space }, members.map((m) => memberOf(m, cosine(vectors.get(m.id)!, centre))));
      await nameTheme(deps, projectId, themeId, cluster);
      res.assigned += members.length; res.created++; touched.add(themeId);
    }
  }
  res.unmatched = usable.length - res.assigned;
  res.touched = [...touched].sort();
  return res;
}

/**
 * Starts the monitor from a finished insight run: each of its themes becomes a monitor theme with the same name, so the report and the
 * monitor talk about the same groups. Members already in a theme are left where they are; a theme with fewer than `minSize` free members is skipped.
 * Safe to call twice.
 */
export async function seedFromInsights(deps: ThemeDeps & { insights: Pick<InsightStore, "getThemes"> }, projectId: string, insightRunId: string, opts: { minSize?: number } = {}): Promise<{ created: number; skipped: number }> {
  const minSize = opts.minSize ?? MONITOR_DEFAULTS.minSize;
  let created = 0, skipped = 0;
  const space = deps.space;
  for (const th of await deps.insights.getThemes(projectId, insightRunId)) {
    if (!space) { skipped++; continue; } // no embedder space: no vector can be read
    const taken = await deps.themes.assignedIds(projectId, th.evidenceIds);
    const free = th.evidenceIds.filter((i) => !taken.has(i));
    const items = await describeItems(deps.ledger, projectId, free);
    const vectors = await deps.ledger.getVectors(projectId, items.map((i) => i.id), space);
    const usable = items.filter((i) => vectors.has(i.id));
    if (usable.length < minSize) { skipped++; continue; }
    const centre = meanVector(usable.map((i) => vectors.get(i.id)!));
    await deps.themes.createTheme({ projectId, label: th.label, centroid: centre, space, seededFrom: th.id }, usable.map((i) => memberOf(i, cosine(vectors.get(i.id)!, centre))));
    created++;
  }
  return { created, skipped };
}
