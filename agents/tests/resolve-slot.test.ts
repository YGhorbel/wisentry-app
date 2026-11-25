import { describe, expect, it } from "vitest";
import type { MastraModelConfig } from "@mastra/core/llm";
import { resolveSlot } from "../src/bedrock-model";
import { FREE_CHAINS, assertFreeOnly, freeChain } from "../src/free-models";
import { assertFreeChainsIndependent, routerModel } from "../src/models";
import { freeChainsSummary } from "../src/models-check";

const KEYS = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k" };
const FREE = { MODEL_PROVIDER_MODE: "free", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", DEPLOY_ENV: "development", ...KEYS };

/** A fake router factory: records every id it is asked to build, never calls a provider. */
function recorder() {
  const ids: string[] = [];
  const make = (id: string): MastraModelConfig => {
    ids.push(id);
    const refuse = async () => { throw new Error("no calls in tests"); };
    return { specificationVersion: "v2", provider: "fake", modelId: id, supportedUrls: {}, doGenerate: refuse, doStream: refuse } as unknown as MastraModelConfig;
  };
  return { ids, make };
}

describe("founder chat step 6: the router slot", () => {
  it("has its own chain with no Qwen and no Gemma id", () => {
    expect(FREE_CHAINS.router).toEqual(["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "openrouter/liquid/lfm-3-1.7b:free"]);
    expect(FREE_CHAINS.router.some((id) => /qwen|gemma/i.test(id))).toBe(false);
  });
  it("MODEL_ROUTER overrides the chain, and the boot check reads it", () => {
    expect(freeChain("router", { ...FREE, MODEL_ROUTER: "groq/openai/gpt-oss-120b" })).toEqual(["groq/openai/gpt-oss-120b"]);
    expect(() => assertFreeOnly({ ...FREE, MODEL_ROUTER: "openrouter/some/paid-model" })).toThrow(/MODEL_ROUTER/);
  });
  it("models-check lists the router slot", () => {
    expect(freeChainsSummary(FREE).router).toEqual(FREE_CHAINS.router);
  });
  it("routerModel: the override, else the free head, else the Bedrock cheap default", () => {
    expect(routerModel({ MODEL_ROUTER: "bedrock/amazon.nova-micro-v1:0" })).toBe("bedrock/amazon.nova-micro-v1:0");
    expect(routerModel(FREE)).toBe("groq/openai/gpt-oss-20b");
    expect(routerModel({})).toBe("bedrock/amazon.nova-lite-v1:0");
  });
  it("the independence rule fails when MODEL_ROUTER names a Verifier-family id", () => {
    expect(() => assertFreeChainsIndependent(FREE)).not.toThrow();
    expect(() => assertFreeChainsIndependent({ ...FREE, MODEL_ROUTER: "openrouter/google/gemma-4-26b-a4b-it:free" })).toThrow(/router chain .* verifier/);
  });
});

describe("resolveSlot", () => {
  it("builds the router chain, not cheap's, although both chains start with gpt-oss-20b", () => {
    const r = recorder();
    resolveSlot("router", FREE, r.make);
    expect(r.ids).toEqual(FREE_CHAINS.router);
    expect(r.ids).not.toContain("groq/qwen/qwen3.8-27b");
  });
  it("builds any other slot's own chain", () => {
    const r = recorder();
    resolveSlot("cheap", FREE, r.make);
    expect(r.ids).toEqual(FREE_CHAINS.cheap);
  });
  it("a one-model override is a single model, not a chain", () => {
    const r = recorder();
    const m = resolveSlot("router", { ...FREE, MODEL_ROUTER: "groq/openai/gpt-oss-120b" }, r.make) as unknown as { modelId: string };
    expect(r.ids).toEqual(["groq/openai/gpt-oss-120b"]);
    expect(m.modelId).toBe("groq/openai/gpt-oss-120b");
  });
  it("refuses outside free mode, and when no provider has a key", () => {
    expect(() => resolveSlot("router", {}, recorder().make)).toThrow(/free mode/);
    expect(() => resolveSlot("router", { MODEL_PROVIDER_MODE: "free" }, recorder().make)).toThrow(/no free provider/i);
  });
  it("refuses an override outside the allowlist", () => {
    expect(() => resolveSlot("router", { ...FREE, MODEL_ROUTER: "groq/not-a-model" }, recorder().make)).toThrow(/allowlist/);
  });
});
