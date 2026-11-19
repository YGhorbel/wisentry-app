import { z } from "zod";
import { promptHash } from "../visibility/seed";
import type { VisStore } from "../visibility/store";
import type { Origin } from "../visibility/types";
import type { GscStore } from "./gsc/store";
import { MATCH_METHOD } from "./match";
import type { MatchStore } from "./match-store";

/**
 * Prompt research v1: one ranked list of a project's visibility prompts (suggester guesses, Brief, user, and Search Console
 * candidates from A13), ranked by the impressions Search Console shows for the queries that match each prompt (A6 rows).
 * Read-only: no model, no embedding, no network, nothing saved. True AI prompt volumes are out of scope (no source).
 * Use it to decide which prompts to enable or keep under the spend cap.
 */

// Tie order when impressions and clicks are equal: what the founder typed first, guesses last.
const ORIGIN_ORDER: Record<Origin, number> = { user: 0, brief: 1, suggested: 2, search_console: 3 };

const input = z.object({ projectId: z.string().min(1).max(200), days: z.number().int().min(1).max(480).optional() });

export type RankedPrompt = {
  rank: number; promptId: string; text: string; source: Origin; enabled: boolean;
  impressions: number; clicks: number;
  /** `search_console` when at least one query counted toward this prompt; `none` otherwise. */
  signal: "search_console" | "none";
};
export type PromptResearchDeps = { projectId: string; days?: number; gsc: GscStore; vis: Pick<VisStore, "listPrompts">; matches: MatchStore };
export type PromptResearchResult = { status: "ok"; pullId: string | null; ranked: RankedPrompt[] };

export async function rankPrompts(deps: PromptResearchDeps): Promise<PromptResearchResult> {
  const { projectId, days } = input.parse({ projectId: deps.projectId, days: deps.days });
  const prompts = await deps.vis.listPrompts(projectId);
  const totals = new Map<string, { impressions: number; clicks: number }>();
  const add = (promptId: string, impressions: number, clicks: number) => {
    const t = totals.get(promptId) ?? { impressions: 0, clicks: 0 };
    t.impressions += impressions;
    t.clicks += clicks;
    totals.set(promptId, t);
  };

  const stored = prompts.length > 0 ? await deps.gsc.latest(projectId, days) : undefined;
  if (stored) {
    const byQuery = new Map(stored.pull.queries.map((q) => [q.key, q]));
    const byHash = new Map(prompts.map((p) => [p.textHash, p.id]));
    for (const m of await deps.matches.list(projectId, stored.id, MATCH_METHOD)) {
      const n = byQuery.get(m.query);
      if (!n) continue;
      // A matched query counts toward its prompt. An unmatched one still counts when its text is a stored prompt
      // (a candidate saved by A13 before the next match run).
      const target = m.matched && m.promptId ? m.promptId : byHash.get(promptHash(m.query));
      if (target && prompts.some((p) => p.id === target)) add(target, n.impressions, n.clicks);
    }
  }

  const rows = prompts.map((p) => {
    const t = totals.get(p.id);
    return { promptId: p.id, text: p.text, source: p.source, enabled: p.enabled, impressions: t?.impressions ?? 0, clicks: t?.clicks ?? 0, signal: t ? ("search_console" as const) : ("none" as const) };
  });
  rows.sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks || ORIGIN_ORDER[a.source] - ORIGIN_ORDER[b.source] || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  return { status: "ok", pullId: stored?.id ?? null, ranked: rows.map((r, i) => ({ rank: i + 1, ...r })) };
}
