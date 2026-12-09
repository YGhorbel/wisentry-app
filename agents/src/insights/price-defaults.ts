import { isAllowedFreeModel } from "../free-models";
import type { Price } from "../listener/budget";

/**
 * Default price of the insight and report writer model, in US dollars per million input and output tokens (#205, founder decision 2026-11-19:
 * "eng sets the defaults from each configured model's published price ($0 for free models)"). INSIGHT_PRICE_IN_PER_MTOK and
 * INSIGHT_PRICE_OUT_PER_MTOK override it (quote.ts). Keys are the router ids as configured in models.ts, matched exactly, because a Bedrock price
 * depends on the endpoint (an in-region id and a `us.` / `global.` profile can be priced differently).
 *
 * Paid prices come only from the provider's official pricing page:
 * https://aws.amazon.com/bedrock/pricing/ (on-demand, US East N. Virginia, per 1M tokens), read 2026-11-19.
 * A model not confirmed there has no default and keeps today's behaviour (no price, so the quote's cost is null).
 *
 * Free models (OpenRouter `:free` ids, and the Groq and Gemini free-plan ids of free-models.ts) cost 0; see insightPriceDefault.
 */
export const INSIGHT_PRICE_DEFAULTS: Record<string, Price> = {
  "bedrock/moonshotai.kimi-k2.5": { inPerMTok: 0.6, outPerMTok: 3 }, // MODEL_MID default, so the insight writer; Bedrock pricing page, 2026-11-19
  "bedrock/mistral.mistral-large-3-675b-instruct": { inPerMTok: 0.5, outPerMTok: 1.5 }, // Verifier default; listed as "Mistral Large 3"; Bedrock pricing page, 2026-11-19
  "bedrock/nvidia.nemotron-super-3-120b": { inPerMTok: 0.15, outPerMTok: 0.65 }, // judge default; listed as "Nemotron 3 Super 120B A12B"; Bedrock pricing page, 2026-11-19
  "bedrock/qwen.qwen3-next-80b-a3b": { inPerMTok: 0.15, outPerMTok: 1.2 }, // eval judge default; Bedrock pricing page, 2026-11-19
  // "bedrock/amazon.nova-lite-v1:0" (cheap default): [PLACEHOLDER: price unconfirmed] no figure for Nova Lite on the Bedrock or Nova pricing page, 2026-11-19
  // "bedrock/us.anthropic.claude-sonnet-4-6" (strong default): [PLACEHOLDER: price unconfirmed] no figure on the Bedrock pricing page, 2026-11-19
};

/** The default price of a model id: 0 for a free model, the table entry for a listed paid model, undefined otherwise (no default). */
export function insightPriceDefault(modelId: string): Price | undefined {
  if (isAllowedFreeModel(modelId)) return { inPerMTok: 0, outPerMTok: 0 };
  return INSIGHT_PRICE_DEFAULTS[modelId];
}
