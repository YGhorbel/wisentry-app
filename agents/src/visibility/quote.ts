import { sha256 } from "../listener/post";
import type { Plan } from "./run";
import type { RunType } from "./targets";

/**
 * The quote a "Run now" caller sees (A7), and its fingerprint: a hash of what the run would ask and cost (run type, engines, job count,
 * worst-case dollars, run cap). A confirm sends the fingerprint back, and the run starts only if a fresh plan has the same one, so a project
 * whose engines or costs changed after the quote is refused instead of run. Counts, target ids and dollars only, never prompt text.
 */
export const FINGERPRINT = /^[a-f0-9]{64}$/;

export function planFingerprint(plan: Plan, runType: RunType): string {
  const targets = [...new Set(plan.jobs.map((j) => j.target.id))].sort();
  return sha256(JSON.stringify([runType, targets, plan.jobs.length, plan.quoteUsd, plan.settings.maxUsdRun]));
}

export function runQuote(plan: Plan, runType: RunType) {
  const targets = [...new Set(plan.jobs.map((j) => j.target.id))];
  return { usd: plan.quoteUsd, jobs: plan.jobs.length, targets, maxUsdRun: plan.settings.maxUsdRun, runType, skipped: plan.skipped, fingerprint: planFingerprint(plan, runType) };
}
