import type { Budget, Estimate, RunBudget, SpendKind, Spent } from "../listener/budget";
import { usdOf } from "./prices";
import { monthOf, type SpendStore } from "./store";

export type CapReason = "monthly_cap" | "total_cap";
export type SpendDeps = {
  store: SpendStore; clock: () => Date;
  /** Defaults: dollars per project per month, and across all projects per month. */
  caps: { projectUsd: number; totalUsd: number };
  /** Used to price a model call whose estimate names no model. */
  defaultModelId?: string;
};
export type OpenInput = { projectId: string; runKind: string; runId: string; /** The run's quote in dollars: held for the run and the run's ceiling. */ holdUsd: number };
export type ProjectBudget = { ok: true; budget: Budget; /** True once a quote was refused because the run's hold or the spend record ran out: the run was stopped by the money limit. */ capped(): boolean; /** Writes the last events and releases the hold. Call once, in a finally. */ close(): Promise<void> } | { ok: false; reason: CapReason; message: string };

const HOLD_TTL_MS = 60 * 60 * 1000; // a run that dies without close() frees its dollars after an hour
const money = (n: number) => `$${n.toFixed(2)}`;
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

/** One plain message for a founder, shown when a run is refused or stopped by a monthly limit. */
export function monthlyCapMessage(reason: CapReason, limitUsd: number, now: Date): string {
  const next = MONTHS[(now.getUTCMonth() + 1) % 12];
  if (reason === "total_cap") return `Wisentry reached its overall monthly limit of ${money(limitUsd)}. Nothing more runs until 1 ${next}.`;
  return `This project reached its ${money(limitUsd)} monthly limit. Nothing more runs until 1 ${next} unless the limit is raised.`;
}

const NO_CAPS: RunBudget = { maxModelCalls: Infinity, maxInputTokens: Infinity, maxOutputTokens: Infinity, maxPages: Infinity, maxPaidCalls: Infinity, maxEmbedTexts: Infinity, maxUsd: Infinity };

/**
 * P07: the monthly layer above every run budget. Open it once per run, then pass `budget` as the `parent` of the run's own `createBudget`:
 * every quote is checked against the run's hold and every spend is priced and appended to the spend record.
 * Fail closed: if the record cannot be written, the next quote is refused.
 */
export async function openProjectBudget(deps: SpendDeps, input: OpenInput): Promise<ProjectBudget> {
  const now = deps.clock();
  const month = monthOf(now);
  const projectCap = (await deps.store.limit(input.projectId)) ?? deps.caps.projectUsd;
  const held = await deps.store.hold({ runId: input.runId, projectId: input.projectId, usd: input.holdUsd, month, projectCapUsd: projectCap, totalCapUsd: deps.caps.totalUsd, now, ttlMs: HOLD_TTL_MS });
  if (!held.ok) return { ok: false, reason: held.reason, message: monthlyCapMessage(held.reason, held.reason === "total_cap" ? deps.caps.totalUsd : projectCap, now) };

  const s: Spent = { modelCalls: 0, paidCalls: 0, paidUsd: 0, pages: 0, embedTexts: 0, inputTokens: 0, outputTokens: 0 };
  let usd = 0, failed = false, capped = false;
  const pending: Promise<void>[] = [];
  const priceOf = (kind: SpendKind, e: Estimate): number => {
    if (kind === "model") return e.usd ?? usdOf(e.modelId ?? deps.defaultModelId, e.inputTokens ?? 0, e.outputTokens ?? 0);
    if (kind === "paid" || kind === "embed") return e.usd ?? 0;
    return 0;
  };
  const budget: Budget = {
    caps: NO_CAPS,
    quote: (kind, est) => {
      const fits = !failed && usd + priceOf(kind, est) <= input.holdUsd + 1e-9;
      if (!fits) capped = true;
      return fits;
    },
    spend(kind, actual) {
      const cost = priceOf(kind, actual);
      usd += cost;
      if (kind === "model") { s.modelCalls++; s.inputTokens += actual.inputTokens ?? 0; s.outputTokens += actual.outputTokens ?? 0; }
      else if (kind === "paid") { s.paidCalls++; s.paidUsd += actual.usd ?? 0; }
      else if (kind === "page") s.pages++;
      else s.embedTexts += actual.n ?? 0;
      if (cost === 0 && kind !== "model") return; // pages and free embeds cost nothing: no event
      pending.push(deps.store.append({ projectId: input.projectId, runKind: input.runKind, runId: input.runId, kind, ...(kind === "model" ? { modelId: actual.modelId ?? deps.defaultModelId } : {}), inputTokens: actual.inputTokens ?? 0, outputTokens: actual.outputTokens ?? 0, usd: cost, at: deps.clock() })
        .catch(() => { failed = true; }));
    },
    spent: () => ({ ...s }),
    costUsd: () => usd,
  };
  return { ok: true, budget, capped: () => capped, close: async () => { await Promise.all(pending); await deps.store.release(input.runId); } };
}
