import { z } from "zod";
import type { VisStore } from "../visibility/store";
import type { GscStore } from "./gsc/store";
import { MATCH_METHOD, brandTokens, matchQueries, type QueryMatch } from "./match";
import type { MatchStore } from "./match-store";

const input = z.object({ projectId: z.string().min(1).max(200), days: z.number().int().min(1).max(480).optional() });

export type MatchRunDeps = { projectId: string; days?: number; gsc: GscStore; vis: Pick<VisStore, "listPrompts" | "listEntities">; matches: MatchStore };
export type MatchedQuery = QueryMatch & { clicks: number; impressions: number };
export type MatchRunResult =
  | { status: "no_pull" }
  | { status: "ok"; noPrompts: boolean; pullId: string; method: string; matched: MatchedQuery[]; unmatched: MatchedQuery[]; counts: { queries: number; matched: number; unmatched: number } };

/**
 * A6 v1 runner: match the queries of the newest Search Console pull (or the newest of `days` days) to the project's enabled
 * visibility prompts, and store every query (matched or not) under the method name. Re-running replaces that pull's rows.
 * With no enabled prompts every query is still stored and listed as unmatched and `noPrompts` is true: unmatched queries are never dropped. No model, no network. Brand words come from the project's brand entity (name, aliases, domain stems).
 */
export async function runPromptMatch(deps: MatchRunDeps): Promise<MatchRunResult> {
  const { projectId, days } = input.parse({ projectId: deps.projectId, days: deps.days });
  const stored = await deps.gsc.latest(projectId, days);
  if (!stored) return { status: "no_pull" };
  const prompts = (await deps.vis.listPrompts(projectId)).filter((p) => p.enabled);
  const brand = brandTokens((await deps.vis.listEntities(projectId)).filter((e) => e.kind === "brand"));
  const results = matchQueries(stored.pull.queries.map((q) => ({ query: q.key })), prompts, { brand });
  await deps.matches.replace(projectId, stored.id, MATCH_METHOD, results);
  const numbers = new Map(stored.pull.queries.map((q) => [q.key, q]));
  const withNumbers = (m: QueryMatch): MatchedQuery => ({ ...m, clicks: numbers.get(m.query)?.clicks ?? 0, impressions: numbers.get(m.query)?.impressions ?? 0 });
  const matched = results.filter((r) => r.matched).map(withNumbers);
  const unmatched = results.filter((r) => !r.matched).map(withNumbers);
  return { status: "ok", noPrompts: prompts.length === 0, pullId: stored.id, method: MATCH_METHOD, matched, unmatched, counts: { queries: results.length, matched: matched.length, unmatched: unmatched.length } };
}
