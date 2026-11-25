// Prices for the report eval's cost quote (scripts/eval-report.ts), in dollars per million tokens. Fails closed: an unknown paid id throws.
import { isAllowedFreeModel } from "../free-models";
import { BEDROCK_PRICES, type Price } from "../visibility/eval/prices";

type Env = Record<string, string | undefined>;

export function evalPriceOf(id: string, opts: { strongId: string; env: Env }): Price {
  const bare = id.replace(/^bedrock\//, "").replace(/^(us|eu|apac|global)\./, "");
  const own = BEDROCK_PRICES[bare];
  if (own) return own;
  const i = Number(opts.env.REPORT_READTHROUGH_PRICE_IN_PER_M), o = Number(opts.env.REPORT_READTHROUGH_PRICE_OUT_PER_M);
  if (id === opts.strongId && Number.isFinite(i) && Number.isFinite(o) && i > 0 && o > 0) return { inPerM: i, outPerM: o };
  if (isAllowedFreeModel(id)) return { inPerM: 0, outPerM: 0 }; // allowlisted free ids only (live OpenRouter :free, Groq), like src/spend/prices.ts; a bare :free suffix is not enough
  throw new Error(`no price for ${id}: add it to BEDROCK_PRICES, or set REPORT_READTHROUGH_PRICE_IN_PER_M and REPORT_READTHROUGH_PRICE_OUT_PER_M (dollars per million tokens) for the read-through model`);
}
