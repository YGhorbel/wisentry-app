import type { Budget } from "../listener/budget";

/**
 * P07 / 8-a: a view of a budget that names the model on every model quote and spend, so the monthly record prices each call by its own model
 * and not by the run's default. A model already named on an estimate is kept. Non-model spends pass through. The price table is
 * `visibility/eval/prices.ts`; a model id missing from it is counted at the dearest listed price (see `priceModel`), so a gap can only
 * make a cap trip early.
 */
export function forModel(budget: Budget, modelId: string | undefined): Budget {
  if (!modelId) return budget;
  return {
    ...budget,
    quote: (kind, est) => budget.quote(kind, kind === "model" ? { ...est, modelId: est.modelId ?? modelId } : est),
    spend: (kind, actual) => budget.spend(kind, kind === "model" ? { ...actual, modelId: actual.modelId ?? modelId } : actual),
  };
}
