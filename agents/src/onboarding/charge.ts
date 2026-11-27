import { charged, type Charged } from "../spend/charge";
import { holdUsdFromEnv } from "../spend/config";
import type { SpendDeps } from "../spend/project-budget";

type Usage = { inputTokens: number; outputTokens: number };
/** Worst-case tokens quoted before each kind of call (the hold is the ceiling; the real usage is what is charged). */
const ESTIMATE = { understand: { inputTokens: 3000, outputTokens: 1200 }, respond: { inputTokens: 3000, outputTokens: 800 }, infer: { inputTokens: 4000, outputTokens: 1500 } } as const;

/** Dollars held for one onboarding model call (SPEND_HOLD_USD_ONBOARDING). */
export const onboardingHoldUsd = (env: Record<string, string | undefined> = process.env): number => holdUsdFromEnv(env, "SPEND_HOLD_USD_ONBOARDING", 0.05);

/**
 * Charges one onboarding model call to the project's monthly record (P07). A refusal means the call was not made: the caller falls back to
 * its template path, so a founder at the limit can still continue and finish. The ONBOARDING_LIMITS token ceilings stay as an extra brake.
 * `wfRunId` is the Mastra workflow run id, written on the spend event (H18).
 */
export function chargeOnboarding<T>(spend: SpendDeps | undefined, projectId: string, kind: keyof typeof ESTIMATE, call: () => Promise<T>, usageOf: (v: T) => Usage | undefined, wfRunId?: string): Promise<Charged<T>> {
  return charged(spend, { projectId, runKind: "onboarding", holdUsd: onboardingHoldUsd(), estimate: ESTIMATE[kind], ...(wfRunId ? { wfRunId } : {}) }, call, usageOf).then((r) => {
    if (!r.ok) console.warn(JSON.stringify({ level: "warn", step: "onboarding.capped", step_kind: kind, reason: r.reason })); // ids and rule names only
    return r;
  });
}
