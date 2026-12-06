import { newSourceId } from "../../src/ledger/schema";
import { memoryLedgerStore, type LedgerStore } from "../../src/ledger/store";
import { memoryLeases } from "../../src/lease";
import { memoryObservationStore } from "../../src/monitor/observations";
import type { MonitorDeps } from "../../src/monitor/run";
import { memoryMonitorStore } from "../../src/monitor/run-store";
import { memoryThemeStore } from "../../src/monitor/store";
import { EMBED_DIM } from "../../src/models";
import { FAKE_SPACE } from "../../src/ledger/embed";
import type { DailyCell, Entity } from "../../src/visibility/types";

export const rid = () => Math.random().toString(36).slice(2, 10);
/** Topic k is one direction; each item adds a small private noise, so items of one topic sit near 0.92 and topics sit at 0. */
export const vec = (topic: number, n: number): number[] => {
  const v = new Array<number>(EMBED_DIM).fill(0);
  v[topic] = 1;
  v[200 + (n % 700)] = 0.3;
  return v;
};
export type Post = { topic: number; n: number; day: string; host: string };

/** Adds posts (one source and one evidence row each, with a stored vector) and returns their evidence ids. */
export async function addPosts(ledger: LedgerStore, projectId: string, posts: Post[]): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, p] of posts.entries()) {
    const text = `post ${projectId} ${p.topic}-${p.n}-${i}-${rid()}`;
    const s = await ledger.addSource({ id: newSourceId(), projectId, url: `https://${p.host}/t/${rid()}${i}`, sourceType: "post", fetchedAt: `${p.day}T12:00:00Z`, publishedAt: `${p.day}T10:00:00Z`, language: "en", text, textHash: `h-${rid()}`, threadKey: `${projectId}-${rid()}` });
    const e = await ledger.addEvidence({ projectId, sourceId: s.id, quote: text, kind: "observed", confidence: 0.8, language: "en", publishedAt: `${p.day}T10:00:00Z` });
    await ledger.setEmbedding(projectId, e.id, vec(p.topic, p.n), FAKE_SPACE);
    ids.push(e.id);
  }
  return ids;
}

export type VisFake = { cells: DailyCell[]; entities: Entity[] };
export function makeWorld(opts: { start?: string } = {}) {
  const ledger = memoryLedgerStore();
  const themes = memoryThemeStore();
  const obs = memoryObservationStore();
  const store = memoryMonitorStore();
  const leases = memoryLeases();
  const posts: string[] = [];
  const vis: VisFake = { cells: [], entities: [] };
  let now = new Date(`${opts.start ?? "2026-11-10"}T09:00:00Z`);
  const routed: string[] = [];
  const deps: MonitorDeps = {
    ledger, themes, obs, store, leases, clock: () => now, embedSpace: FAKE_SPACE,
    vis: { readRollups: async (_p, from) => vis.cells.filter((c) => c.day >= from), listEntities: async () => vis.entities },
    pending: async (p, limit, space) => {
      if (!space) return [];
      const have = await ledger.getVectors(p, posts, space);
      const taken = await themes.assignedIds(p, posts);
      const evidence = await ledger.getEvidence(p, posts);
      return posts.filter((id) => have.has(id) && !taken.has(id) && evidence.has(id)).slice(0, limit);
    },
    route: async (a) => { routed.push(a.id); },
  };
  return {
    deps, ledger, themes, obs, store, leases, vis, routed,
    setDay: (day: string) => { now = new Date(`${day}T09:00:00Z`); },
    add: async (projectId: string, p: Post[]) => { const ids = await addPosts(ledger, projectId, p); posts.push(...ids); return ids; },
    project: () => `test-mon-${rid()}`,
  };
}
export type World = ReturnType<typeof makeWorld>;

export type TextPost = { text: string; day: string; host: string };
/** Posts with real text and no stored vector: the monitor run embeds them itself (with a fake embedder in tests). */
export async function addTextPosts(ledger: LedgerStore, projectId: string, posts: TextPost[]): Promise<string[]> {
  const ids: string[] = [];
  for (const [i, p] of posts.entries()) {
    const s = await ledger.addSource({ id: newSourceId(), projectId, url: `https://${p.host}/t/${rid()}${i}`, sourceType: "post", fetchedAt: `${p.day}T12:00:00Z`, publishedAt: `${p.day}T10:00:00Z`, language: "en", text: p.text, textHash: `h-${rid()}`, threadKey: `${projectId}-${rid()}` });
    ids.push((await ledger.addEvidence({ projectId, sourceId: s.id, quote: p.text, kind: "observed", confidence: 0.8, language: "en", publishedAt: `${p.day}T10:00:00Z` })).id);
  }
  return ids;
}
