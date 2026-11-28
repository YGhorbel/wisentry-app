import type { Budget } from "../listener/budget";
import { openProjectBudget, type CapReason, type SpendDeps } from "./project-budget";

type Usage = { inputTokens: number; outputTokens: number };
export type ChargeInput = {
  projectId: string; runKind: string; /** Dollars held for this one call and its ceiling. */ holdUsd: number;
  /** The model that makes the call (priced from the price list); falls back to the deps' default model. */ modelId?: string;
  /** Worst-case tokens, quoted before the call: a call that cannot fit its hold is not made. */ estimate: Usage;
  /** H18: the Mastra workflow run the call belongs to, written on its spend event. */ wfRunId?: string;
};

/** A quote must fit both budgets and a spend lands in both: a run's own ceilings plus the monthly record. */
export const bothBudgets = (a: Budget, b: Budget): Budget => ({ ...a, quote: (k, e) => a.quote(k, e) && b.quote(k, e), spend: (k, e) => { a.spend(k, e); b.spend(k, e); } });

export type Charged<T> = { ok: true; value: T } | { ok: false; reason: CapReason };

/**
 * P07 for a single small model call (an onboarding turn step, the Brief extractor, the suggester): take a hold, quote the call, make it,
 * settle the real tokens into the monthly record and release the hold. A refusal means the call was NOT made. The caller keeps its own
 * token ceilings as an extra brake. With no spend record wired (tests, local runs) the call goes straight through.
 * If the call throws nothing is charged (its usage is unknown), the hold is released and the error goes on.
 */
export async function charged<T>(spend: SpendDeps | undefined, i: ChargeInput, call: () => Promise<T>, usageOf: (v: T) => Usage | undefined): Promise<Charged<T>> {
  if (!spend) return { ok: true, value: await call() };
  const pb = await openProjectBudget(spend, { projectId: i.projectId, runKind: i.runKind, runId: `${i.runKind}:${crypto.randomUUID()}`, holdUsd: i.holdUsd, ...(i.wfRunId !== undefined ? { wfRunId: i.wfRunId } : {}) });
  if (!pb.ok) return { ok: false, reason: pb.reason };
  try {
    const modelId = i.modelId ?? spend.defaultModelId;
    if (!pb.budget.quote("model", { ...i.estimate, ...(modelId ? { modelId } : {}) })) return { ok: false, reason: pb.stopReason() ?? "monthly_cap" }; // H21: the cap that binds
    const value = await call();
    const u = usageOf(value);
    if (u) pb.budget.spend("model", { inputTokens: u.inputTokens, outputTokens: u.outputTokens, ...(modelId ? { modelId } : {}) });
    return { ok: true, value };
  } finally {
    await pb.close();
  }
}
