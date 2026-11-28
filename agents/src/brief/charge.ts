import { charged, type Charged } from "../spend/charge";
import { holdUsdFromEnv } from "../spend/config";
import type { SpendDeps } from "../spend/project-budget";

type Usage = { inputTokens: number; outputTokens: number };
/** Worst-case tokens quoted before each Brief model call (the hold is the ceiling; the real usage is what is charged). */
const ESTIMATE = { extract: { inputTokens: 12000, outputTokens: 2000 }, suggest: { inputTokens: 2000, outputTokens: 1000 } } as const;

/** Dollars held for one Brief model call (SPEND_HOLD_USD_BRIEF). */
export const briefHoldUsd = (env: Record<string, string | undefined> = process.env): number => holdUsdFromEnv(env, "SPEND_HOLD_USD_BRIEF", 0.1);

/** Charges the Brief extractor or suggester to the project's monthly record (P07). A refusal means the model was not called.
 *  `wfRunId` is the Mastra workflow run id, written on the spend event (H18). */
export function chargeBrief<T>(spend: SpendDeps | undefined, projectId: string, kind: keyof typeof ESTIMATE, modelId: string | undefined, call: () => Promise<T>, usageOf: (v: T) => Usage | undefined, wfRunId?: string): Promise<Charged<T>> {
  return charged(spend, { projectId, runKind: `brief_${kind}`, holdUsd: briefHoldUsd(), estimate: ESTIMATE[kind], ...(modelId ? { modelId } : {}), ...(wfRunId ? { wfRunId } : {}) }, call, usageOf).then((r) => {
    if (!r.ok) console.warn(JSON.stringify({ level: "warn", step: "brief.capped", step_kind: kind, reason: r.reason })); // ids and rule names only
    return r;
  });
}
