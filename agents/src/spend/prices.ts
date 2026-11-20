import { isAllowedFreeModel } from "../free-models";
import { BEDROCK_PRICES, type Price } from "../visibility/eval/prices";

export type { Price };

const DEAREST: Price = Object.values(BEDROCK_PRICES).reduce((m, p) => ({ inPerM: Math.max(m.inPerM, p.inPerM), outPerM: Math.max(m.outPerM, p.outPerM) }), { inPerM: 0, outPerM: 0 });

/**
 * Price of a model id in dollars per million tokens. A model that is not listed is priced at the dearest listed model, so a missing
 * entry can only make a cap trip early, never late (the same rule as scripts/eval-report.ts).
 */
export function priceModel(modelId: string | undefined): Price {
  if (!modelId) return DEAREST;
  if (isAllowedFreeModel(modelId)) return { inPerM: 0, outPerM: 0 }; // MR1: free-tier models (allowlisted ids, OpenRouter :free) cost nothing; the cap logic is unchanged
  const id = modelId.replace(/^bedrock\//, "").replace(/^(us|eu|apac|global)\./, "");
  return BEDROCK_PRICES[id] ?? DEAREST;
}

export const usdOf = (modelId: string | undefined, inputTokens: number, outputTokens: number): number => {
  const p = priceModel(modelId);
  return (inputTokens / 1e6) * p.inPerM + (outputTokens / 1e6) * p.outPerM;
};
