import { describe, expect, it } from "vitest";
import { capsFromEnv, quoteInsightRun } from "../src/insights/quote";
import { INSIGHT_PRICE_DEFAULTS, insightPriceDefault } from "../src/insights/price-defaults";

const FREE = { MODEL_PROVIDER_MODE: "free", GROQ_API_KEY: "k" };

describe("INSIGHT_PRICE defaults (#205)", () => {
  it("the default Bedrock insight model (Kimi K2.5) gets its published price with no env set", () => {
    expect(capsFromEnv({}).price).toEqual({ inPerMTok: 0.6, outPerMTok: 3 });
  });

  it("free models resolve to 0: the free-mode default chain, an OpenRouter :free id and an allowlisted free-tier id", () => {
    expect(capsFromEnv(FREE).price).toEqual({ inPerMTok: 0, outPerMTok: 0 });
    expect(capsFromEnv({ ...FREE, MODEL_INSIGHT: "openrouter/google/gemma-4-31b-it:free" }).price).toEqual({ inPerMTok: 0, outPerMTok: 0 });
    expect(insightPriceDefault("groq/openai/gpt-oss-120b")).toEqual({ inPerMTok: 0, outPerMTok: 0 });
    expect(insightPriceDefault("google/gemini-3.8-flash")).toEqual({ inPerMTok: 0, outPerMTok: 0 });
  });

  it("a free run quotes a cost of 0, not null", () => {
    const { caps, price } = capsFromEnv(FREE);
    expect(quoteInsightRun("segments", caps("segments"), 60, false, price).costUsd).toBe(0);
  });

  it("the env override wins over the default, in bedrock and in free mode", () => {
    const o = { INSIGHT_PRICE_IN_PER_MTOK: "1.25", INSIGHT_PRICE_OUT_PER_MTOK: "4" };
    expect(capsFromEnv(o).price).toEqual({ inPerMTok: 1.25, outPerMTok: 4 });
    expect(capsFromEnv({ ...FREE, ...o }).price).toEqual({ inPerMTok: 1.25, outPerMTok: 4 });
  });

  it("an override with one side missing or not a number keeps the default", () => {
    expect(capsFromEnv({ INSIGHT_PRICE_IN_PER_MTOK: "9" }).price).toEqual({ inPerMTok: 0.6, outPerMTok: 3 });
    expect(capsFromEnv({ INSIGHT_PRICE_IN_PER_MTOK: "9", INSIGHT_PRICE_OUT_PER_MTOK: "bad" }).price).toEqual({ inPerMTok: 0.6, outPerMTok: 3 });
  });

  it("an unknown model keeps today's behaviour: no price, so the quote's cost is null", () => {
    const { caps, price } = capsFromEnv({ MODEL_INSIGHT: "bedrock/example.unknown-model-v1:0" });
    expect(price).toBeUndefined();
    expect(quoteInsightRun("explore", caps("explore"), 10, false, price).costUsd).toBeNull();
  });

  it("a paid override in free mode (Hugging Face) is not priced as free", () => {
    expect(capsFromEnv({ ...FREE, HF_TOKEN: "k", MODEL_INSIGHT: "huggingface/deepseek-ai/DeepSeek-V3.2" }).price).toBeUndefined();
  });

  it("models whose price was not confirmed on an official page have no default", () => {
    expect(insightPriceDefault("bedrock/amazon.nova-lite-v1:0")).toBeUndefined();
    expect(insightPriceDefault("bedrock/us.anthropic.claude-sonnet-4-6")).toBeUndefined();
  });

  it("the table holds dollars per million tokens, never negative, keyed by bedrock router ids", () => {
    for (const [id, p] of Object.entries(INSIGHT_PRICE_DEFAULTS)) {
      expect(id.startsWith("bedrock/")).toBe(true);
      expect(p.inPerMTok).toBeGreaterThanOrEqual(0);
      expect(p.outPerMTok).toBeGreaterThanOrEqual(0);
    }
  });
});
