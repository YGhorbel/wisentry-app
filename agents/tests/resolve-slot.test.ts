import { afterEach, describe, expect, it, vi } from "vitest";
import type { MastraModelConfig } from "@mastra/core/llm";
import { resolveSlot } from "../src/bedrock-model";
import { ROUTER_GENERATE_MS, ROUTER_STEP_MS, routerAgentModel } from "../src/ask-router/choose";
import { GENERATE_MS } from "../src/fallback-model";
import { FREE_CHAINS, assertFreeOnly, assertNoSilentTraining, freeChain, trainingVendors } from "../src/free-models";
import { assertFreeChainsIndependent, familyOf, routerModel } from "../src/models";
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

describe("the router chain passes step 10a's guards", () => {
  // Every slot but cheap, mid and router pinned to a model that does not train, so only those default chains are judged (as in free-training-mixed).
  const PINNED = { MODEL_PROVIDER_MODE: "free", ...KEYS, MODEL_STRONG: "groq/openai/gpt-oss-120b", MODEL_JUDGE: "groq/openai/gpt-oss-20b",
    MODEL_VERIFIER: "openrouter/google/gemma-4-31b-it:free", MODEL_EVAL_JUDGE: "groq/openai/gpt-oss-20b", MODEL_VIS_JUDGE: "groq/openai/gpt-oss-20b" };
  it("F11: no router link trains on prompts, so its default chain passes outside development without the opt-in", () => {
    expect(trainingVendors(FREE_CHAINS.router, { DEPLOY_ENV: "production" })).toEqual([]);
    expect(trainingVendors(FREE_CHAINS.router, { DEPLOY_ENV: "development" })).toEqual([]);
    for (const DEPLOY_ENV of ["production", "staging", "development"]) expect(() => assertNoSilentTraining({ ...PINNED, DEPLOY_ENV })).not.toThrow();
  });
  it("the Verifier's chain shares no id or family with the router chain", () => {
    const fams = new Set(FREE_CHAINS.verifier.map(familyOf));
    for (const id of FREE_CHAINS.router) {
      expect(FREE_CHAINS.verifier).not.toContain(id);
      expect(fams.has(familyOf(id)), `router member ${id}`).toBe(false);
    }
  });
  it("the router rule itself fires: a Verifier on the router's gpt-oss family fails, naming router and verifier", () => {
    // Writers on Qwen so only the router rule can clash with a gpt-oss Verifier.
    const env = { ...FREE, MODEL_CHEAP: "groq/qwen/qwen3.8-27b", MODEL_MID: "groq/qwen/qwen3.8-27b", MODEL_VERIFIER: "groq/openai/gpt-oss-120b" };
    expect(() => assertFreeChainsIndependent(env)).toThrow(/router chain shares the model family "openai-oss" with the verifier chain/);
  });
});

/** A fake factory whose hanging links' generate hangs until aborted; every other link answers at once with its own id. Never calls a provider. */
function hangingHead(...hanging: string[]) {
  const answered: string[] = [];
  const make = (id: string): MastraModelConfig => {
    const doGenerate = (o: { abortSignal?: AbortSignal }) => hanging.includes(id)
      ? new Promise((_, reject) => o.abortSignal?.addEventListener("abort", () => reject(o.abortSignal?.reason)))
      : (answered.push(id), Promise.resolve({ content: [{ type: "text", text: id }] }));
    return { specificationVersion: "v2", provider: "fake", modelId: id, supportedUrls: {}, doGenerate, doStream: doGenerate } as unknown as MastraModelConfig;
  };
  return { answered, make };
}
type Gen = { doGenerate: (o: unknown) => Promise<unknown> };

describe("resolveSlot: the per-link generate timeout", () => {
  afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });
  const start = () => { vi.useFakeTimers(); vi.spyOn(console, "warn").mockImplementation(() => {}); return hangingHead(FREE_CHAINS.router[0]); };
  const second = { content: [{ text: FREE_CHAINS.router[1] }] };

  it("a generateMs option moves a hanging head to the next link after that many ms", async () => {
    const f = start();
    const out = (resolveSlot("router", FREE, f.make, { generateMs: 4_000 }) as unknown as Gen).doGenerate({});
    await vi.advanceTimersByTimeAsync(3_999);
    expect(f.answered).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(out).resolves.toMatchObject(second);
  });
  it("without the option the default stays 20 s (GENERATE_MS)", async () => {
    const f = start();
    const out = (resolveSlot("router", FREE, f.make) as unknown as Gen).doGenerate({});
    await vi.advanceTimersByTimeAsync(GENERATE_MS - 1);
    expect(f.answered).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(out).resolves.toMatchObject(second);
  });
  it("without the option FALLBACK_GENERATE_TIMEOUT_MS in the given env sets it", async () => {
    const f = start();
    const out = (resolveSlot("router", { ...FREE, FALLBACK_GENERATE_TIMEOUT_MS: "1500" }, f.make) as unknown as Gen).doGenerate({});
    await vi.advanceTimersByTimeAsync(1_500);
    await expect(out).resolves.toMatchObject(second);
  });
  it("the router agent's model uses ROUTER_GENERATE_MS (3 s, so every link of its chain fits its 10 s step)", async () => {
    expect(ROUTER_GENERATE_MS).toBe(3_000);
    const f = start();
    const out = (routerAgentModel(FREE, f.make) as unknown as Gen).doGenerate({});
    await vi.advanceTimersByTimeAsync(ROUTER_GENERATE_MS - 1);
    expect(f.answered).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    await expect(out).resolves.toMatchObject(second);
  });
  it("links x ROUTER_GENERATE_MS stays under ROUTER_STEP_MS for the router chain, so the last link starts and ends inside the step", () => {
    expect(FREE_CHAINS.router.length * ROUTER_GENERATE_MS).toBeLessThan(ROUTER_STEP_MS);
  });
  it("with every link but the last hanging, the router's last link answers before ROUTER_STEP_MS", async () => {
    vi.useFakeTimers(); vi.spyOn(console, "warn").mockImplementation(() => {});
    const chain = FREE_CHAINS.router;
    const last = chain[chain.length - 1];
    const f = hangingHead(...chain.slice(0, -1));
    const out = (routerAgentModel(FREE, f.make) as unknown as Gen).doGenerate({});
    await vi.advanceTimersByTimeAsync((chain.length - 1) * ROUTER_GENERATE_MS);
    expect(f.answered).toEqual([last]);
    expect((chain.length - 1) * ROUTER_GENERATE_MS).toBeLessThan(ROUTER_STEP_MS);
    await expect(out).resolves.toMatchObject({ content: [{ text: last }] });
  });
});
