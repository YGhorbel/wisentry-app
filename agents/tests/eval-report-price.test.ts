import { describe, expect, it } from "vitest";
import { evalPriceOf } from "../src/report/eval-price";

const STRONG = "bedrock/us.anthropic.claude-sonnet-4-6";
const FREE = "openrouter/google/gemma-4-31b-it:free";
const UNKNOWN_PAID = "bedrock/vendor.not-a-listed-model";

describe("eval-report quote prices", () => {
  it("prices an OpenRouter :free id at $0 in and out", () => {
    expect(evalPriceOf(FREE, { strongId: STRONG, env: {} })).toEqual({ inPerM: 0, outPerM: 0 });
  });

  it("prices a :free read-through id at $0 too when no override is set", () => {
    expect(evalPriceOf(FREE, { strongId: FREE, env: {} })).toEqual({ inPerM: 0, outPerM: 0 });
  });

  it("still prices listed Bedrock ids from BEDROCK_PRICES", () => {
    expect(evalPriceOf(STRONG, { strongId: STRONG, env: {} })).toEqual({ inPerM: 3.3, outPerM: 16.5 });
  });

  it("fails closed on an unknown paid id with the same error", () => {
    expect(() => evalPriceOf(UNKNOWN_PAID, { strongId: STRONG, env: {} })).toThrow(
      `no price for ${UNKNOWN_PAID}: add it to BEDROCK_PRICES, or set REPORT_READTHROUGH_PRICE_IN_PER_M and REPORT_READTHROUGH_PRICE_OUT_PER_M (dollars per million tokens) for the read-through model`,
    );
  });

  it("does not treat an id that only contains :free (not as a suffix) as free", () => {
    expect(() => evalPriceOf("openrouter/vendor/model:free-trial", { strongId: STRONG, env: {} })).toThrow(/^no price for /);
  });

  it("REPORT_READTHROUGH_PRICE_* still prices an unlisted read-through model", () => {
    const env = { REPORT_READTHROUGH_PRICE_IN_PER_M: "2", REPORT_READTHROUGH_PRICE_OUT_PER_M: "8" };
    expect(evalPriceOf(UNKNOWN_PAID, { strongId: UNKNOWN_PAID, env })).toEqual({ inPerM: 2, outPerM: 8 });
  });

  it("REPORT_READTHROUGH_PRICE_* applies to the read-through model only; other unknown paid ids still fail", () => {
    const env = { REPORT_READTHROUGH_PRICE_IN_PER_M: "2", REPORT_READTHROUGH_PRICE_OUT_PER_M: "8" };
    expect(() => evalPriceOf(UNKNOWN_PAID, { strongId: STRONG, env })).toThrow(/^no price for /);
  });

  it("prices an allowlisted free Groq id (the free-mode writer) at $0, like src/spend/prices.ts", () => {
    expect(evalPriceOf("groq/qwen/qwen3.8-27b", { strongId: STRONG, env: {} })).toEqual({ inPerM: 0, outPerM: 0 });
  });

  it("a Groq id that is not on the free allowlist still fails closed", () => {
    expect(() => evalPriceOf("groq/vendor/not-allowlisted", { strongId: STRONG, env: {} })).toThrow(/^no price for /);
  });

  it("an explicit REPORT_READTHROUGH_PRICE_* override wins over the $0 free price for the read-through model", () => {
    const env = { REPORT_READTHROUGH_PRICE_IN_PER_M: "2", REPORT_READTHROUGH_PRICE_OUT_PER_M: "8" };
    expect(evalPriceOf(FREE, { strongId: FREE, env })).toEqual({ inPerM: 2, outPerM: 8 });
  });

  // A bare `:free` suffix is not enough: only isAllowedFreeModel decides $0, like src/spend/prices.ts.
  it.each([
    "openrouter/thinkingmachines/inkling-2-small:free", // dead (DEAD_FREE_IDS)
    "bedrock/vendor.paid-model:free",
    "huggingface/meta-llama/Llama-3.1-8B-Instruct:free",
    "notaprovider/x:free",
  ])("fails closed on %s, a :free id the free allowlist refuses", (id) => {
    expect(() => evalPriceOf(id, { strongId: STRONG, env: {} })).toThrow(/^no price for /);
  });

  it("fails closed when the read-through model itself is a non-allowlisted :free id", () => {
    const id = "bedrock/vendor.paid-model:free";
    expect(() => evalPriceOf(id, { strongId: id, env: {} })).toThrow(/^no price for /);
  });

  it("still prices a live allowlisted OpenRouter :free id at $0", () => {
    expect(evalPriceOf("openrouter/nvidia/nemotron-3.5-lightning:free", { strongId: STRONG, env: {} })).toEqual({ inPerM: 0, outPerM: 0 });
  });
});
