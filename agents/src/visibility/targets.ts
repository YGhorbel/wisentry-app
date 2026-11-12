import { ENGINES, type Terms } from "./engines";
import { buildApiTargets } from "./target-api";
import { stubTarget } from "./target-stub";
import type { Cadence, Citation } from "./types";

/**
 * P8: one manifest entry per way of asking an answer engine: id, engine, terms status, price per answer, cadence.
 * Prices are placeholders from list prices read in October 2026 (a per-answer typical and worst case, env-overridable);
 * they are re-checked against each provider's official page and replaced by measured numbers at V2-f.
 * No target is asked in a customer run unless its terms are "ok"; scraping targets are blocked until a terms check.
 */
export type RunType = "dev" | "internal_test" | "customer";
export type AskContext = { brand: string; competitors: string[] };
export type AskOpts = { signal?: AbortSignal; timeoutMs?: number };
export type AskResult = {
  text: string; citations: Citation[]; sources: { url: string; title?: string }[]; searchQueries: string[];
  modelVersion: string; inputTokens: number; outputTokens: number; costUsd: number;
};
export type AnswerTarget = {
  id: string; engineId: string; surface: "api" | "scraped"; terms: Terms; price: { typicalUsd: number; worstUsd: number }; cadence: Cadence;
  /** An API key and model id are set (always true for the stub and for blocked entries, which are never asked). */
  configured: boolean;
  ask(prompt: { text: string; language?: string; country?: string }, ctx: AskContext, opts: AskOpts): Promise<AskResult>;
};

/** Short kinds only: the response body and the key never travel with an error. */
export class TargetError extends Error {
  constructor(readonly kind: "auth" | "rate_limited" | "engine_error" | "engine_timeout") { super(kind); this.name = "TargetError"; }
}

const blocked = (id: string, engineId: string, surface: "api" | "scraped"): AnswerTarget => ({
  id, engineId, surface, terms: "blocked", price: { typicalUsd: 0, worstUsd: 0 }, cadence: "weekly", configured: false,
  ask: async () => { throw new TargetError("engine_error"); },
});

export function buildTargets(env: Record<string, string | undefined>, fetchFn: typeof fetch = fetch): AnswerTarget[] {
  return [
    { ...stubTarget("any"), id: "stub" },
    ...buildApiTargets(env, fetchFn),
    blocked("ai-overview-scrape", "google-ai-overview", "scraped"),
    blocked("chatgpt-ui-scrape", "chatgpt", "scraped"),
  ];
}

type Skipped = Record<string, number>;
/**
 * Which targets may run for the engines a project switched on. Dev runs use the stub only (never an API, never a cost). Other runs use the
 * engine's API target when its terms allow this run type and it is configured; everything else is counted by reason id and not asked.
 */
export function runnableTargets(
  targets: AnswerTarget[], engineIds: string[], env: Record<string, string | undefined>, runType: RunType,
): { targets: AnswerTarget[]; skipped: Skipped } {
  const out: AnswerTarget[] = [];
  const skipped: Skipped = {};
  const skip = (id: string) => { skipped[id] = (skipped[id] ?? 0) + 1; };
  const termsOk = (t: AnswerTarget): boolean =>
    t.terms === "ok" || (runType === "internal_test" && (t.terms === "internal_test_only" || (t.terms === "needs_review" && env.VIS_ALLOW_NEEDS_REVIEW === "1")));
  for (const engineId of [...new Set(engineIds)]) {
    if (runType === "dev") {
      if (env.DEPLOY_ENV === "production" || !ENGINES.some((e) => e.id === engineId)) skip("target_terms_blocked");
      else out.push(stubTarget(engineId));
      continue;
    }
    const candidates = targets.filter((t) => t.engineId === engineId && t.id !== "stub");
    const allowed = candidates.filter(termsOk);
    if (allowed.length === 0) { skip("target_terms_blocked"); continue; }
    const ready = allowed.find((t) => t.configured);
    if (!ready) { skip("target_not_configured"); continue; }
    out.push(ready);
  }
  return { targets: out, skipped };
}
