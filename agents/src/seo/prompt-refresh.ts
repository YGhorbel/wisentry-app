import { logFailure } from "../brief/log";
import type { VisStore } from "../visibility/store";
import type { GscRunResult, RunGscInput } from "./gsc/run";
import type { GscStore } from "./gsc/store";
import { runPromptMatch } from "./match-run";
import type { MatchStore } from "./match-store";
import { runPromptCandidates } from "./prompt-candidates";

/**
 * PR2: after a Search Console pull, match its queries to the project's prompts (A6) and, behind PROMPT_CANDIDATES_AUTO, save
 * the unmatched ones as disabled candidates (A13). Neither part calls a model, an embedding or the network.
 * The result is statuses and counts only: no query text, prompt text, URL or error message (Mastra traces store step output).
 */
export const promptCandidatesAuto = (env: Record<string, string | undefined>): boolean => ["1", "true"].includes((env.PROMPT_CANDIDATES_AUTO ?? "").trim().toLowerCase());

export type RefreshDeps = { gsc: GscStore; vis: Pick<VisStore, "listPrompts" | "listEntities" | "savePrompt">; matches: MatchStore; candidatesAuto: boolean };
export type RefreshCounts = {
  match: "no_pull" | "ok" | "error"; pullId?: string; matched?: number; unmatched?: number;
  candidates: "off" | "no_pull" | "no_matches" | "ok" | "error"; created?: number; skipped?: Record<string, number>;
};
export type RefreshFn = (input: { projectId: string; days?: number }) => Promise<RefreshCounts>;

/** Never throws. A failed part reports "error" with no message; a failed match means the candidates part does not run. */
export async function refreshPromptResearch(deps: RefreshDeps, input: { projectId: string; days?: number }): Promise<RefreshCounts> {
  const { projectId, days } = input;
  let out: RefreshCounts;
  try {
    const m = await runPromptMatch({ projectId, days, gsc: deps.gsc, vis: deps.vis, matches: deps.matches });
    if (m.status === "no_pull") return { match: "no_pull", candidates: deps.candidatesAuto ? "no_pull" : "off" };
    out = { match: "ok", pullId: m.pullId, matched: m.counts.matched, unmatched: m.counts.unmatched, candidates: "off" };
  } catch (e) {
    logFailure("seo.prompt-refresh.match", e);
    return { match: "error", candidates: "off" };
  }
  if (!deps.candidatesAuto) return out;
  try {
    const c = await runPromptCandidates({ projectId, days, gsc: deps.gsc, vis: deps.vis, matches: deps.matches });
    return c.status === "ok" ? { ...out, candidates: "ok", created: c.created.length, skipped: c.skipped } : { ...out, candidates: c.status };
  } catch (e) {
    logFailure("seo.prompt-refresh.candidates", e);
    return { ...out, candidates: "error" };
  }
}

export type PullWithRefresh = (input: RunGscInput) => Promise<GscRunResult & { refresh?: RefreshCounts }>;

/** Wraps a pull so an `ok` result gets the refresh counts. Any other status triggers nothing; a refresh that throws changes nothing. */
export function withRefresh(pull: (input: RunGscInput) => Promise<GscRunResult>, refresh: RefreshFn): PullWithRefresh {
  return async (input) => {
    const out = await pull(input);
    if (out.status !== "ok") return out;
    try { return { ...out, refresh: await refresh({ projectId: input.projectId, days: input.days }) }; } catch (e) { logFailure("seo.prompt-refresh", e); return out; }
  };
}
