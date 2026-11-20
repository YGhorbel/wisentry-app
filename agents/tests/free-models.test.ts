import { describe, expect, it } from "vitest";
import { FREE_CHAINS, FREE_KEY_ENV, assertFreeOnly, freeChain, isAllowedFreeModel, providerMode } from "../src/free-models";
import { assertBedrockOnly, assertFreeChainsIndependent, assertJudgeIndependent, familyOf, modelFor, verifierModel, evalJudgeModel } from "../src/models";
import { priceModel, usdOf } from "../src/spend/prices";

const ALL_KEYS = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k", HF_TOKEN: "k", OLLAMA_API_KEY: "k" };
const FREE = { MODEL_PROVIDER_MODE: "free", ...ALL_KEYS };

describe("MR1 provider mode", () => {
  it("defaults to bedrock and rejects an unknown value", () => {
    expect(providerMode({})).toBe("bedrock");
    expect(providerMode({ MODEL_PROVIDER_MODE: "free" })).toBe("free");
    expect(() => providerMode({ MODEL_PROVIDER_MODE: "paid" })).toThrow();
  });
  it("bedrock mode is unchanged: Bedrock defaults, and a non-Bedrock override still stops boot", () => {
    expect(modelFor("mid", {})).toBe("bedrock/moonshotai.kimi-k2.5");
    expect(verifierModel({})).toMatch(/^bedrock\//);
    expect(() => assertBedrockOnly({ MODEL_MID: "groq/llama-3.3-70b-versatile" })).toThrow(/Amazon Bedrock/);
    expect(() => assertBedrockOnly({ MODEL_PROVIDER_MODE: "bedrock", MODEL_MID: "bedrock/amazon.nova-pro-v1:0" })).not.toThrow();
  });
  it("free mode resolves every tier to a non-Bedrock model, and assertBedrockOnly does not block it", () => {
    for (const t of ["cheap", "mid", "strong", "judge"] as const) expect(modelFor(t, FREE)).not.toMatch(/^bedrock\//);
    expect(verifierModel(FREE)).not.toMatch(/^bedrock\//);
    expect(evalJudgeModel(FREE)).not.toMatch(/^bedrock\//);
    expect(() => assertBedrockOnly(FREE)).not.toThrow();
  });
});

describe("MR1 chains and missing keys", () => {
  it("skips a provider whose key is unset, in order", () => {
    const all = freeChain("mid", FREE).map((m) => m.split("/")[0]);
    expect(all.length).toBeGreaterThan(1);
    const { GROQ_API_KEY: _g, ...noGroq } = FREE;
    expect(freeChain("mid", noGroq).some((m) => m.startsWith("groq/"))).toBe(false);
    expect(freeChain("mid", noGroq).length).toBe(all.filter((p) => p !== "groq").length);
  });
  it("accepts GOOGLE_API_KEY as an alias for the Gemini key", () => {
    const env = { MODEL_PROVIDER_MODE: "free", GOOGLE_API_KEY: "k" };
    expect(freeChain("strong", env).length).toBeGreaterThan(0);
    expect(freeChain("strong", env).every((m) => m.startsWith("google/"))).toBe(true);
  });
  it("boot fails in free mode when a tier has no provider with a key", () => {
    expect(() => assertFreeOnly({ MODEL_PROVIDER_MODE: "free" })).toThrow(/no free provider/i);
    expect(() => assertFreeOnly(FREE)).not.toThrow();
  });
  it("names the five key variables", () => {
    expect(Object.keys(FREE_KEY_ENV).sort()).toEqual(["google", "groq", "huggingface", "ollama-cloud", "openrouter"]);
  });
});

describe("MR1 allowlist guard", () => {
  it("every default chain member is allowlisted, and OpenRouter members are :free", () => {
    for (const chain of Object.values(FREE_CHAINS)) for (const id of chain) {
      expect(isAllowedFreeModel(id)).toBe(true);
      if (id.startsWith("openrouter/")) expect(id.endsWith(":free")).toBe(true);
    }
  });
  it("boot fails on a MODEL_* override outside the allowlist, a paid OpenRouter id, or a Bedrock id", () => {
    expect(() => assertFreeOnly({ ...FREE, MODEL_MID: "groq/not-a-listed-model" })).toThrow(/allowlist/);
    expect(() => assertFreeOnly({ ...FREE, MODEL_STRONG: "openrouter/anthropic/claude-opus-5" })).toThrow(/:free/);
    expect(() => assertFreeOnly({ ...FREE, MODEL_VERIFIER: "bedrock/amazon.nova-pro-v1:0" })).toThrow(/allowlist/);
  });
  it("allows an OpenRouter :free override and an allowlisted override, which wins over the chain", () => {
    const env = { ...FREE, MODEL_CHEAP: "openrouter/google/gemma-4-31b-it:free" };
    expect(() => assertFreeOnly(env)).not.toThrow();
    expect(modelFor("cheap", env)).toBe("openrouter/google/gemma-4-31b-it:free");
  });
});

describe("MR1 independence across chains", () => {
  it("the default chains pass every family rule, with all keys set", () => {
    expect(() => assertFreeChainsIndependent(FREE)).not.toThrow();
    expect(() => assertJudgeIndependent(FREE)).not.toThrow();
  });
  it("fails when the judge is overridden into a generator's family", () => {
    const env = { ...FREE, MODEL_JUDGE: "groq/llama-3.1-8b-instant" }; // cheap is Llama too
    expect(() => assertJudgeIndependent(env)).toThrow(/different model family/);
    expect(() => assertFreeChainsIndependent(env)).toThrow(/family/);
  });
  it("fails when the eval judge shares a family with the detector chain", () => {
    const env = { ...FREE, MODEL_EVAL_JUDGE: "ollama-cloud/gpt-oss:120b" };
    expect(() => assertFreeChainsIndependent(env)).toThrow(/family/);
  });
  it("familyOf knows the new prefixes", () => {
    expect(familyOf("groq/llama-3.3-70b-versatile")).toBe("meta-llama");
    expect(familyOf("huggingface/Qwen/Qwen3.6-27B")).toBe("alibaba-qwen");
    expect(familyOf("openrouter/nvidia/nemotron-3-ultra-550b-a55b:free")).toBe("nvidia-nemotron");
    expect(familyOf("google/gemini-2.5-flash")).toBe("google-gemini");
    expect(familyOf("ollama-cloud/gpt-oss:20b")).toBe("openai-oss");
    expect(familyOf("ollama-cloud/mimo-v2.6-flash")).toBe("xiaomi-mimo");
  });
});

describe("MR1 spend", () => {
  it("free models cost 0, Bedrock and unknown ids keep their prices", () => {
    expect(priceModel("groq/llama-3.3-70b-versatile")).toEqual({ inPerM: 0, outPerM: 0 });
    expect(usdOf("openrouter/google/gemma-4-31b-it:free", 1e6, 1e6)).toBe(0);
    expect(usdOf("bedrock/amazon.nova-lite-v1:0", 1e6, 0)).toBeGreaterThan(0);
    expect(usdOf("openrouter/some/paid-model", 1e6, 0)).toBeGreaterThan(0);
  });
});
