import { z } from "zod";
import { namesIn, promptHash } from "../visibility/seed";
import type { VisStore } from "../visibility/store";
import { newPromptId, type Prompt } from "../visibility/types";
import type { GscStore } from "./gsc/store";
import { MATCH_METHOD } from "./match";
import type { MatchStore } from "./match-store";

/**
 * A13: prompt candidates from Search Console queries that matched no prompt (A6). No model, no embedding, no network.
 * Candidates are stored DISABLED with origin `search_console`; nothing is tracked until the founder enables one
 * (PATCH /projects/:id/visibility/prompts/:promptId with enabled: true, the same route that enables any prompt).
 */

/** Provisional first guess: a query seen fewer times than this in the pull is noise. Untuned. */
export const MIN_CANDIDATE_IMPRESSIONS = 20;
/** Provisional first guess: at most this many new candidates per pull, highest impressions first. Untuned. */
export const MAX_CANDIDATES_PER_PULL = 10;
// Same length bounds as seedFromBrief.
const MIN_LEN = 5;
const MAX_LEN = 120;

const input = z.object({ projectId: z.string().min(1).max(200), days: z.number().int().min(1).max(480).optional() });

export type CandidatesDeps = { projectId: string; days?: number; gsc: GscStore; vis: Pick<VisStore, "listPrompts" | "listEntities" | "savePrompt">; matches: MatchStore };
export type Candidate = { text: string; promptId: string; clicks: number; impressions: number };
export type CandidatesResult =
  | { status: "no_pull" }
  | { status: "no_matches"; pullId: string }
  | { status: "ok"; pullId: string; created: Candidate[]; skipped: Record<string, number> };

const host = (d: string): string => (d.includes("//") ? (() => { try { return new URL(d).hostname; } catch { return d; } })() : d.split("/")[0]!).toLowerCase().replace(/^www\./, "");

/**
 * Takes the unmatched queries of the newest pull (or newest of `days` days), drops branded ones and ones under the floor, ranks by
 * impressions (then clicks, then query), keeps the top MAX_CANDIDATES_PER_PULL, and saves the ones not already a prompt as disabled.
 * The cap applies before the "already a prompt" check, so a re-run looks at the same top list and creates nothing new.
 * An existing prompt (any origin, enabled or not) is never touched, so an approved candidate stays enabled.
 */
export async function runPromptCandidates(deps: CandidatesDeps): Promise<CandidatesResult> {
  const { projectId, days } = input.parse({ projectId: deps.projectId, days: deps.days });
  const stored = await deps.gsc.latest(projectId, days);
  if (!stored) return { status: "no_pull" };
  const rows = await deps.matches.list(projectId, stored.id, MATCH_METHOD);
  if (rows.length === 0) return { status: "no_matches", pullId: stored.id };

  const skipped: Record<string, number> = {};
  const skip = (id: string) => { skipped[id] = (skipped[id] ?? 0) + 1; };
  const brands = (await deps.vis.listEntities(projectId)).filter((e) => e.kind === "brand");
  const brandNames = brands.flatMap((e) => [e.name, ...e.aliases, ...e.domains.flatMap((d) => [host(d), host(d).split(".")[0] ?? ""])]).filter(Boolean);
  const numbers = new Map(stored.pull.queries.map((q) => [q.key, q]));

  const eligible: { text: string; clicks: number; impressions: number }[] = [];
  const seen = new Set<string>();
  for (const r of rows) {
    if (r.matched) continue;
    const text = r.query.replace(/\s+/g, " ").trim();
    if (text.length < MIN_LEN || text.length > MAX_LEN) { skip("bad_length"); continue; }
    const n = numbers.get(r.query);
    if ((n?.impressions ?? 0) < MIN_CANDIDATE_IMPRESSIONS) { skip("below_floor"); continue; }
    if (namesIn(text, brandNames)) { skip("branded"); continue; }
    const hash = promptHash(text);
    if (seen.has(hash)) continue;
    seen.add(hash);
    eligible.push({ text, clicks: n?.clicks ?? 0, impressions: n?.impressions ?? 0 });
  }
  eligible.sort((a, b) => b.impressions - a.impressions || b.clicks - a.clicks || (a.text < b.text ? -1 : a.text > b.text ? 1 : 0));
  const top = eligible.slice(0, MAX_CANDIDATES_PER_PULL);
  if (eligible.length > top.length) skipped.over_cap = eligible.length - top.length;

  const have = new Set((await deps.vis.listPrompts(projectId)).map((p) => p.textHash));
  const created: Candidate[] = [];
  for (const c of top) {
    const textHash = promptHash(c.text);
    if (have.has(textHash)) { skip("already_present"); continue; }
    const prompt: Prompt = { id: newPromptId(), projectId, text: c.text, textHash, tags: [], systemTags: ["non_branded"], source: "search_console", enabled: false };
    await deps.vis.savePrompt(prompt);
    have.add(textHash);
    created.push({ text: c.text, promptId: prompt.id, clicks: c.clicks, impressions: c.impressions });
  }
  return { status: "ok", pullId: stored.id, created, skipped };
}
