import { readFileSync } from "node:fs";
import { emptyBrief, type Brief } from "../../src/brief/schema";
import { newSourceId } from "../../src/ledger/schema";
import type { LedgerStore } from "../../src/ledger/store";
import { newPostId, type Signal } from "../../src/listener/post";
import type { ListenerStore } from "../../src/listener/store";

/** Golden Briefs for the insight modes (brick 6): five synthetic niches with invented ledger evidence. Nothing here comes from real posts. */
export const NICHES = ["finance", "language", "pet", "skincare", "mealkit"] as const;
export type Niche = (typeof NICHES)[number];

export type Group = { name: string; evidence: string[] };
export type Golden = {
  niche: Niche;
  brief: { product: string; oneLiner: string; audience: string; problem: string; competitors: string[]; keywords: string[] };
  sources: Array<{ key: string; text: string; language: string; publishedAt: string; threadKey: string }>;
  evidence: Array<{ key: string; source: string; quote: string; kind: "observed" | "inferred"; language: string; publishedAt: string; confidence: number }>;
  signals: Array<{ evidence: string; label: Signal["label"]; intentStrength: Signal["intentStrength"]; fit: boolean }>;
  expectedSegments: Group[];
  expectedObjections: Group[];
  decoy: string[]; noise: string[]; languages: string[]; injected: string[];
  planted: { unsupportedText: string; inventedIdNote: string };
};

export function loadGolden(niche: Niche): Golden {
  return JSON.parse(readFileSync(new URL(`./golden/${niche}.json`, import.meta.url), "utf8")) as Golden;
}

export function goldenBrief(projectId: string, g: Golden): Brief {
  const t = (value: string) => ({ status: "confirmed" as const, value });
  const l = (value: string[]) => ({ status: "confirmed" as const, value });
  return { ...emptyBrief({ projectId, createdBy: "user" }), version: 1, product: t(g.brief.product), oneLiner: t(g.brief.oneLiner), audience: t(g.brief.audience), problem: t(g.brief.problem), competitors: l(g.brief.competitors), keywords: l(g.brief.keywords) };
}

/** Writes the golden sources and evidence (and the classified signals, when a listener store is given) under one throwaway project id. Returns fixture key to evidence id. */
export async function seedGolden(deps: { ledger: LedgerStore; listener?: ListenerStore }, projectId: string, g: Golden): Promise<Map<string, string>> {
  const srcId = new Map<string, string>();
  for (const s of g.sources) {
    const doc = await deps.ledger.addSource({
      id: newSourceId(), projectId, url: `https://example.com/golden/${g.niche}/${s.key}`, sourceType: "fixture", fetchedAt: "2026-11-01T00:00:00Z",
      publishedAt: s.publishedAt, language: s.language, text: s.text, textHash: `golden-${projectId}-${s.key}`, threadKey: s.threadKey,
    });
    srcId.set(s.key, doc.id);
  }
  const ids = new Map<string, string>();
  for (const e of g.evidence) {
    const rec = await deps.ledger.addEvidence({ projectId, sourceId: srcId.get(e.source)!, quote: e.quote, kind: e.kind, confidence: e.confidence, language: e.language, publishedAt: e.publishedAt });
    ids.set(e.key, rec.id);
  }
  if (deps.listener) {
    for (const [i, s] of g.signals.entries()) {
      await deps.listener.saveSignal({ projectId, postId: newPostId(), label: s.label, intentStrength: s.intentStrength, fit: s.fit, reason: "golden", model: "fixture", cacheKey: `golden-${g.niche}-${i}`, evidenceId: ids.get(s.evidence) });
    }
  }
  return ids;
}

/**
 * A group counts as found when some shipped claim cites at least two of the group's evidence rows and at least half of what it cites
 * lies in the group. (A claim may cite fewer rows than the group holds: the quote miner shows a theme's best few.)
 */
export function groupsFound(groups: Group[], claims: Array<{ evidenceIds: string[] }>, ids: Map<string, string>): { found: string[]; missed: string[] } {
  const found: string[] = [], missed: string[] = [];
  for (const g of groups) {
    const members = new Set(g.evidence.map((k) => ids.get(k)));
    const hit = claims.some((c) => {
      const inside = c.evidenceIds.filter((id) => members.has(id)).length;
      return inside >= 2 && inside / c.evidenceIds.length >= 0.5;
    });
    (hit ? found : missed).push(g.name);
  }
  return { found, missed };
}
