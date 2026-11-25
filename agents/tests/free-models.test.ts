import { describe, expect, it } from "vitest";
import { DEAD_FREE_IDS, FREE_ALLOWLIST, FREE_CHAINS, FREE_KEY_ENV, PAID_OVERRIDE_ONLY, TRAINING_PROVIDERS, assertFreeOnly, freeChain, isAllowedFreeModel, isPaidOverrideModel, providerMode, trainsOnPrompts, vendorOf } from "../src/free-models";
import { assertReadthroughIndependent } from "../src/models";
import { assertBedrockOnly, assertFreeChainsIndependent, assertJudgeIndependent, familyOf, modelFor, verifierModel, evalJudgeModel } from "../src/models";
import { priceModel, usdOf } from "../src/spend/prices";

const ALL_KEYS = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k", HF_TOKEN: "k", OLLAMA_API_KEY: "k" };
// 10b: mid (Gemma), judge, visJudge and strong default chains only hold training vendors, so boot needs the MR1b opt-in (tested below without it).
const FREE = { MODEL_PROVIDER_MODE: "free", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", DEPLOY_ENV: "development", ...ALL_KEYS };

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
    const all = freeChain("cheap", FREE).map((m) => m.split("/")[0]);
    expect(all).toEqual(["groq", "groq", "openrouter"]);
    const { GROQ_API_KEY: _g, ...noGroq } = FREE;
    expect(freeChain("cheap", noGroq).some((m) => m.startsWith("groq/"))).toBe(false);
    expect(freeChain("cheap", noGroq).length).toBe(1);
  });
  it("accepts GOOGLE_API_KEY as an alias for the Google key", () => {
    const env = { MODEL_PROVIDER_MODE: "free", DEPLOY_ENV: "development", GOOGLE_API_KEY: "k" };
    expect(freeChain("mid", env)).toEqual(["google/gemma-4-31b-it"]);
    expect(freeChain("mid", env).every((m) => m.startsWith("google/"))).toBe(true);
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
    const env = { ...FREE, MODEL_JUDGE: "groq/openai/gpt-oss-120b" }; // cheap is gpt-oss too
    expect(() => assertJudgeIndependent(env)).toThrow(/different model family/);
    expect(() => assertFreeChainsIndependent(env)).toThrow(/family/);
  });
  it("fails when the eval judge shares a family with the detector chain", () => {
    const env = { ...FREE, MODEL_EVAL_JUDGE: "groq/openai/gpt-oss-120b" };
    expect(() => assertFreeChainsIndependent(env)).toThrow(/family/);
  });
  it("familyOf knows the new prefixes", () => {
    expect(familyOf("groq/openai/gpt-oss-20b")).toBe("openai-oss");
    expect(familyOf("huggingface/Qwen/Qwen3.6-27B")).toBe("alibaba-qwen");
    expect(familyOf("openrouter/nvidia/nemotron-3-ultra-550b-a55b:free")).toBe("nvidia-nemotron");
    expect(familyOf("google/gemini-2.5-flash")).toBe("google");
    expect(familyOf("ollama-cloud/gpt-oss:20b")).toBe("openai-oss");
    expect(familyOf("ollama-cloud/mimo-v2.6-flash")).toBe("xiaomi-mimo");
  });
});

describe("MR1 free-plan defaults (research #136)", () => {
  const providers = (id: string): string => id.split("/")[0];
  it("no default chain uses Hugging Face or Ollama Cloud, but both stay recognised for an explicit override", () => {
    for (const chain of Object.values(FREE_CHAINS)) for (const id of chain) expect(["huggingface", "ollama-cloud"]).not.toContain(providers(id));
    expect(() => assertFreeOnly({ ...FREE, MODEL_MID: "huggingface/Qwen/Qwen3.6-27B" })).not.toThrow();
    expect(Object.keys(FREE_KEY_ENV)).toEqual(expect.arrayContaining(["huggingface", "ollama-cloud"]));
  });
  it("rejects gemini-2.5-pro and every Ollama Cloud id (no free plan, billed per token)", () => {
    for (const id of ["google/gemini-2.5-pro"]) {
      expect(isAllowedFreeModel(id), id).toBe(false);
      expect(() => assertFreeOnly({ ...FREE, MODEL_MID: id }), id).toThrow(/allowlist/);
    }
    for (const id of ["gpt-oss:20b", "gpt-oss:120b", "gemma4:31b", "deepseek-v4.1-flash", "nemotron-3-super", "nemotron-3-nano:30b", "mistral-large-3:675b"]) {
      expect(isAllowedFreeModel(`ollama-cloud/${id}`), id).toBe(false);
      expect(() => assertFreeOnly({ ...FREE, MODEL_MID: `ollama-cloud/${id}` }), id).toThrow(/allowlist/);
    }
    for (const id of ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite"]) expect(isAllowedFreeModel(`google/${id}`), id).toBe(true);
  });
  it("Google's own API (free plan trains on prompts) is never a first choice and only ever the last links of a chain", () => {
    for (const [slot, chain] of Object.entries(FREE_CHAINS)) {
      expect(providers(chain[0]), `${slot} first choice`).not.toBe("google");
      const firstGoogle = chain.findIndex((id) => providers(id) === "google");
      if (firstGoogle >= 0) chain.slice(firstGoogle).forEach((id) => expect(providers(id), `${slot} after Gemini`).toBe("google"));
    }
    expect(FREE_CHAINS.mid.at(-1)).toBe("google/gemma-4-31b-it");
    expect(FREE_CHAINS.strong.some((id) => providers(id) === "google")).toBe(false); // 10b: Gemini removed from strong
  });
  it("uses the 10b picks for cheap, mid, judge and Verifier", () => {
    expect(FREE_CHAINS.cheap[0]).toBe("groq/openai/gpt-oss-20b");
    expect(FREE_CHAINS.mid[0]).toBe("openrouter/google/gemma-4-31b-it:free");
    expect(FREE_CHAINS.judge[0]).toBe("openrouter/nvidia/nemotron-3.5-lightning:free");
    expect(FREE_CHAINS.verifier).toEqual(["groq/qwen/qwen3.8-27b"]);
    expect(providers(FREE_CHAINS.strong[0])).toMatch(/^(groq|openrouter)$/);
  });
  it("default chains hold no model the registry marks deprecated", () => {
    const dep = ["groq/llama-3.1-8b-instant", "groq/llama-3.3-70b-versatile", "groq/qwen/qwen3.6-27b"];
    for (const chain of Object.values(FREE_CHAINS)) for (const id of chain) expect(dep).not.toContain(id);
  });
  it("Gemma and Gemini are one Google family (finding 5), so a Gemini strong override fails against the Gemma mid", () => {
    for (const id of ["openrouter/google/gemma-4-31b-it:free", "google/gemma-4-31b-it", "google/gemini-3.5-flash", "google/gemini-3.8-flash"]) expect(familyOf(id), id).toBe("google");
    const env = { ...FREE, MODEL_STRONG: "google/gemini-3.5-flash" };
    expect(() => assertFreeChainsIndependent(env)).toThrow(/strong chain shares the model family "google" with the mid chain/);
    expect(() => assertReadthroughIndependent(env)).toThrow(/different family/);
  });
  it("finding 5 holds on Bedrock ids too: google.gemma and google.gemini are the one google family", () => {
    for (const id of ["bedrock/google.gemma-3-27b-it", "bedrock/eu.google.gemma-3-12b-it", "bedrock/google.gemini-3.5-flash"]) expect(familyOf(id), id).toBe("google");
  });
});

describe("free chains from research #164", () => {
  const ALL_SLOTS = Object.values(FREE_CHAINS).flat();
  const providers = (id: string): string => id.split("/")[0];
  it("removes the dead ids from every chain and rejects them as an override", () => {
    const dead = ["ollama-cloud/nemotron-3-nano:30b", "ollama-cloud/mistral-large-3:675b", "openrouter/xingchen-agi/xing4.0-29b-a4b:free", "openrouter/liquid/lfm-2.5-2.6b:free", "openrouter/thinkingmachines/inkling-2-small:free", "google/gemini-2.5-flash"];
    expect(DEAD_FREE_IDS).toEqual(expect.arrayContaining(dead));
    for (const id of dead) {
      expect(ALL_SLOTS, id).not.toContain(id);
      expect(isAllowedFreeModel(id), id).toBe(false);
      expect(() => assertFreeOnly({ ...FREE, MODEL_EVAL_JUDGE: id }), id).toThrow(/allowlist/);
    }
  });
  it("Hugging Face and Ollama Cloud have no free plan: out of the free allowlist, Hugging Face kept as a paid override only", () => {
    expect(FREE_ALLOWLIST).not.toHaveProperty("huggingface");
    expect(FREE_ALLOWLIST).not.toHaveProperty("ollama-cloud");
    expect(isAllowedFreeModel("huggingface/Qwen/Qwen3.6-27B")).toBe(false);
    expect(PAID_OVERRIDE_ONLY.huggingface).toContain("Qwen/Qwen3.6-27B");
    expect(isPaidOverrideModel("huggingface/Qwen/Qwen3.6-27B")).toBe(true);
    expect(isPaidOverrideModel("groq/openai/gpt-oss-20b")).toBe(false);
    expect(usdOf("huggingface/Qwen/Qwen3.6-27B", 1e6, 0)).toBeGreaterThan(0); // marked paid: spend caps count it
    for (const id of ALL_SLOTS) expect(isPaidOverrideModel(id), id).toBe(false);
  });
  it("free mode never picks a paid provider for a default chain, even with every key set", () => {
    for (const slot of Object.keys(FREE_CHAINS) as Array<keyof typeof FREE_CHAINS>) {
      for (const id of freeChain(slot, FREE)) expect(["huggingface", "ollama-cloud"], `${slot}: ${id}`).not.toContain(providers(id));
    }
  });
  it("flags training by the model's vendor segment: Google, NVIDIA and Thinking Machines", () => {
    expect(TRAINING_PROVIDERS).toEqual(expect.arrayContaining(["google", "nvidia", "thinkingmachines"]));
    expect(vendorOf("openrouter/nvidia/nemotron-3.5-lightning:free")).toBe("nvidia");
    expect(vendorOf("google/gemini-3.8-flash")).toBe("google");
    expect(vendorOf("groq/openai/gpt-oss-120b")).toBe("openai");
    expect(trainsOnPrompts("openrouter/nvidia/nemotron-3.5-lightning:free")).toBe(true);
    expect(trainsOnPrompts("openrouter/nvidia/nemotron-3.5-super-vl:free")).toBe(true);
    expect(trainsOnPrompts("openrouter/thinkingmachines/inkling-2-small:free")).toBe(true);
    expect(trainsOnPrompts("google/gemini-3.8-flash")).toBe(true);
    expect(trainsOnPrompts("openrouter/google/gemma-4-31b-it:free")).toBe(true);
    // Terms not verified for these OpenRouter :free vendors (data_policy unpublished, 2026-11-19), so they are flagged to be safe.
    // Outside development all of them, ling too; in development ling is exempt while ZDR-routed (tests/zdr-routing.test.ts).
    for (const id of FREE_CHAINS.strong) expect(trainsOnPrompts(id, {}), id).toBe(true);
    expect(trainsOnPrompts("groq/openai/gpt-oss-20b")).toBe(false);
    expect(trainsOnPrompts("openrouter/liquid/lfm-3-1.7b:free")).toBe(false);
  });
  it("matches the whole vendor segment, not a prefix of the id", () => {
    expect(trainsOnPrompts("openrouter/nvidiax/model:free")).toBe(false);
    expect(trainsOnPrompts("openrouter/googlefork/model:free")).toBe(false);
    expect(trainsOnPrompts("groq/openai/nvidia-tuned")).toBe(false);
  });
  it("mid is the Gemma chain (10b), evalJudge uses cohere north-mini-code, visJudge adds nemotron-3.5-super-vl", () => {
    expect(FREE_CHAINS.mid).toEqual(["openrouter/google/gemma-4-31b-it:free", "openrouter/google/gemma-4-26b-a4b-it:free", "google/gemma-4-31b-it"]);
    expect(FREE_CHAINS.evalJudge).toEqual(["openrouter/recursive/flint-v1.0:free", "openrouter/cohere/north-mini-code:free"]);
    expect(FREE_CHAINS.visJudge).toEqual(["openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "openrouter/nvidia/nemotron-3.5-super-vl:free"]);
  });
  it("strong cannot take gpt-oss-120b: as the read-through it must not share the gpt-oss family with cheap", () => {
    expect(FREE_CHAINS.strong).not.toContain("groq/openai/gpt-oss-120b");
    const env = { ...FREE, MODEL_STRONG: "groq/openai/gpt-oss-120b" };
    expect(() => assertFreeChainsIndependent(env)).toThrow(/strong chain shares the model family "openai-oss"/);
    expect(() => assertReadthroughIndependent(env)).toThrow(/different family/);
  });
  it("without the MR1b opt-in, a default chain of training vendors only stops boot and names the override", () => {
    // 10b: mid is all Gemma (vendor google) and is checked before strong, so mid is the chain that stops boot.
    const { FREE_MODE_ALLOW_TRAINING_PROVIDERS: _o, DEPLOY_ENV: _d, ...noOptIn } = FREE;
    expect(() => assertFreeOnly(noOptIn)).toThrow(/mid chain would run only on google, whose.*training on prompts.*MODEL_MID.*FREE_MODE_ALLOW_TRAINING_PROVIDERS/);
  });
});

describe("free chains refresh (2026-11-19, founder bug: dead strong chain)", () => {
  const DEV = { ...FREE, DEPLOY_ENV: "development" };
  // FREE carries DEPLOY_ENV=development since the training opt-in is refused elsewhere; OUT is the same env outside development.
  const OUT: Record<string, string | undefined> = { ...FREE, DEPLOY_ENV: undefined };
  const isGemini = (id: string) => id.startsWith("google/");
  it("strong has at least 3 models from at least 2 vendors outside development, and every one passes the family rules", () => {
    const chain = freeChain("strong", OUT);
    expect(chain.length).toBeGreaterThanOrEqual(3);
    expect(new Set(chain.map(vendorOf)).size).toBeGreaterThanOrEqual(2);
    expect(() => assertFreeChainsIndependent(OUT)).not.toThrow();
    expect(() => assertFreeChainsIndependent(DEV)).not.toThrow();
    expect(() => assertReadthroughIndependent(DEV)).not.toThrow();
    expect(() => assertFreeOnly(DEV)).not.toThrow();
  });
  it("keeps a google/ id (mid's last Gemma link) in a default chain only when DEPLOY_ENV=development", () => {
    expect(freeChain("mid", DEV)).toContain("google/gemma-4-31b-it");
    expect(freeChain("strong", DEV).some(isGemini)).toBe(false);
    for (const env of [OUT, { ...FREE, DEPLOY_ENV: "production" }, { ...FREE, DEPLOY_ENV: "staging" }]) {
      for (const slot of Object.keys(FREE_CHAINS) as Array<keyof typeof FREE_CHAINS>) expect(freeChain(slot, env).some(isGemini), `${slot} ${env.DEPLOY_ENV}`).toBe(false);
    }
    expect(freeChain("mid", { MODEL_PROVIDER_MODE: "free", GOOGLE_API_KEY: "k" })).toEqual([]);
  });
  it("refuses a Gemini override outside development, and accepts it in development", () => {
    expect(() => assertFreeOnly({ ...OUT, MODEL_STRONG: "google/gemini-3.5-flash" })).toThrow(/Gemini model.*only when DEPLOY_ENV=development/);
    expect(() => assertFreeOnly({ ...DEV, MODEL_STRONG: "google/gemini-3.5-flash" })).not.toThrow();
  });
  it("cheap, which carries the Guide, has two Groq gpt-oss links before OpenRouter, no Qwen (the Verifier's family) and no Gemini", () => {
    expect(FREE_CHAINS.cheap).toEqual(["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "openrouter/liquid/lfm-3-1.7b:free"]);
  });
  it("holds no id found dead on 2026-11-19", () => {
    for (const id of ["openrouter/thinkingmachines/inkling-2-small:free", "openrouter/xingchen-agi/xing4.0-29b-a4b:free", "google/gemini-3.8-flash", "google/gemini-2.5-flash"]) expect(Object.values(FREE_CHAINS).flat(), id).not.toContain(id);
  });
});

describe("free chains 10b (#275)", () => {
  it("AC1: FREE_CHAINS is the 10b table", () => {
    expect(FREE_CHAINS).toEqual({
      cheap: ["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "openrouter/liquid/lfm-3-1.7b:free"],
      mid: ["openrouter/google/gemma-4-31b-it:free", "openrouter/google/gemma-4-26b-a4b-it:free", "google/gemma-4-31b-it"],
      strong: ["openrouter/inclusionai/ling-3.2-flash:free", "openrouter/baidu/ernie-5.5-flash-preview:free", "openrouter/dots-studio/dots-3-note-preview:free"],
      judge: ["openrouter/nvidia/nemotron-3.5-lightning:free", "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free"],
      verifier: ["groq/qwen/qwen3.8-27b"],
      evalJudge: ["openrouter/recursive/flint-v1.0:free", "openrouter/cohere/north-mini-code:free"],
      visJudge: ["openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "openrouter/nvidia/nemotron-3.5-super-vl:free"],
    });
  });
  it("AC2: every key set and DEPLOY_ENV=production fails boot on mid, naming the vendor; development with the opt-in boots", () => {
    expect(() => assertFreeOnly({ MODEL_PROVIDER_MODE: "free", DEPLOY_ENV: "production", ...ALL_KEYS })).toThrow(/mid chain would run only on google, whose/);
    expect(() => assertFreeOnly({ MODEL_PROVIDER_MODE: "free", DEPLOY_ENV: "development", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", ...ALL_KEYS })).not.toThrow();
  });
});

describe("MR1 spend", () => {
  it("free models cost 0, Bedrock and unknown ids keep their prices", () => {
    expect(priceModel("groq/openai/gpt-oss-20b")).toEqual({ inPerM: 0, outPerM: 0 });
    expect(usdOf("openrouter/google/gemma-4-31b-it:free", 1e6, 1e6)).toBe(0);
    expect(usdOf("bedrock/amazon.nova-lite-v1:0", 1e6, 0)).toBeGreaterThan(0);
    expect(usdOf("openrouter/some/paid-model", 1e6, 0)).toBeGreaterThan(0);
  });
});
