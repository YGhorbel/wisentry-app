/**
 * Token prices for the evaluation's cost report, in US dollars per million tokens. Bedrock numbers are the standard on-demand tier in
 * us-east-1, read from the AWS Pricing API on 2026-11-11; prices change, so set VIS_PRICE_IN_PER_M and VIS_PRICE_OUT_PER_M to override
 * (they also price models that are not listed, such as a Gemini judge).
 */
export type Price = { inPerM: number; outPerM: number };
export const BEDROCK_PRICES: Record<string, Price> = {
  "amazon.nova-lite-v1:0": { inPerM: 0.06, outPerM: 0.24 },
  "amazon.nova-pro-v1:0": { inPerM: 0.8, outPerM: 3.2 },
  "mistral.mistral-large-3-675b-instruct": { inPerM: 0.5, outPerM: 1.5 },
  "nvidia.nemotron-super-3-120b": { inPerM: 0.15, outPerM: 0.65 },
  "deepseek.v3.2": { inPerM: 0.62, outPerM: 1.85 },
  "qwen.qwen3-next-80b-a3b": { inPerM: 0.14, outPerM: 1.2 }, // the eval judge (DEFAULT_EVAL_JUDGE)
  "anthropic.claude-sonnet-4-6": { inPerM: 3.3, outPerM: 16.5 }, // the report read-through; AWS Pricing API 2026-11-16 (was 3 / 15 from list price)
  "cohere.embed-v4:0": { inPerM: 0.12, outPerM: 0 }, // embeddings (D12); check against the AWS Pricing API
  // Step Q candidates, standard tier, AWS Pricing API 2026-11-16 (04-build-order.md item 123). Kimi K3 is not listed: its output price was not found.
  "openai.gpt-oss-120b-1:0": { inPerM: 0.15, outPerM: 0.6 },
  "moonshotai.kimi-k2.5": { inPerM: 0.6, outPerM: 3 },
  "zai.glm-4.7": { inPerM: 0.6, outPerM: 2.2 },
  "zai.glm-5": { inPerM: 1, outPerM: 3.2 },
  "minimax.minimax-m2.5": { inPerM: 0.3, outPerM: 1.2 },
  "anthropic.claude-haiku-4-5-20251001-v1:0": { inPerM: 1.1, outPerM: 5.5 },
  "anthropic.claude-opus-4-6-v1": { inPerM: 5.5, outPerM: 27.5 },
};

const num = (v: string | undefined): number | undefined => {
  const n = Number(v);
  return v?.trim() && Number.isFinite(n) && n >= 0 ? n : undefined;
};

export function priceFor(modelId: string, env: Record<string, string | undefined> = process.env): Price | undefined {
  const inPerM = num(env.VIS_PRICE_IN_PER_M);
  const outPerM = num(env.VIS_PRICE_OUT_PER_M);
  if (inPerM !== undefined && outPerM !== undefined) return { inPerM, outPerM };
  if (!modelId.startsWith("bedrock/")) return undefined;
  const id = modelId.slice("bedrock/".length).replace(/^(us|eu|apac|global)\./, "");
  return BEDROCK_PRICES[id];
}

export const costOf = (u: { inputTokens: number; outputTokens: number }, p: Price): number => (u.inputTokens / 1e6) * p.inPerM + (u.outputTokens / 1e6) * p.outPerM;
