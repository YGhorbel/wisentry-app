import { describe, expect, it } from "vitest";
import { resolveModel } from "../src/bedrock-model";
import { FREE_CHAINS, NO_TRAINING_IF_ZDR, TRAINING_PROVIDERS, assertFreeOnly, trainsOnPrompts, vendorOf } from "../src/free-models";
import { makeRouterProbe } from "../src/models-check";
import { ZDR_ROUTED, withZdrRouting, zdrRoutingFor } from "../src/zdr-routing";

const LING = "openrouter/inclusionai/ling-3.2-flash:free";
const ERNIE = "openrouter/baidu/ernie-5.5-flash-preview:free";
const DOTS = "openrouter/dots-studio/dots-3-note-preview:free";
const GEMINI = "google/gemini-3.5-flash";
const ANT_ZDR = { only: ["antdigital"], allow_fallbacks: false, zdr: true, data_collection: "deny" };
const DEV = { DEPLOY_ENV: "development" };

type Opts = { providerOptions?: Record<string, Record<string, unknown>>; prompt?: unknown };
/** A fake router model that records the call options it was given. Nothing leaves the process. */
const fakeModel = (id: string, seen: Array<{ id: string; o: Opts }>) => ({
  modelId: id,
  specificationVersion: "v2",
  doGenerate: async (o: Opts) => { seen.push({ id, o }); return { content: [] }; },
  doStream: async (o: Opts) => { seen.push({ id, o }); return { stream: new ReadableStream() }; },
});

describe("ling's training flag goes with its ZDR routing (founder approval 2026-11-19, dev only)", () => {
  it("ling routes only to Ant Digital's zero-retention endpoint, with no fallback and data collection denied", () => {
    expect(zdrRoutingFor(LING)).toEqual(ANT_ZDR);
  });
  it("every id marked training=false despite a training vendor carries the full ZDR routing", () => {
    const ids = [...new Set([...Object.values(FREE_CHAINS).flat(), ...NO_TRAINING_IF_ZDR])];
    for (const id of ids) {
      if (!TRAINING_PROVIDERS.includes(vendorOf(id)) || trainsOnPrompts(id, DEV)) continue;
      const r = zdrRoutingFor(id);
      expect(r, id).toBeDefined();
      expect(r?.zdr, id).toBe(true);
      expect(r?.allow_fallbacks, id).toBe(false);
      expect(r?.data_collection, id).toBe("deny");
      expect(r?.only.length, id).toBeGreaterThan(0);
    }
  });
  it("ling is training=false in development only, and only while its routing is attached", () => {
    expect(trainsOnPrompts(LING, DEV)).toBe(false);
    expect(trainsOnPrompts(LING, {})).toBe(true);
    expect(trainsOnPrompts(LING, { DEPLOY_ENV: "production" })).toBe(true);
    expect(trainsOnPrompts(LING, DEV, {})).toBe(true); // routing removed: the flag comes back
  });
  it("a routing that lets OpenRouter fall back, allows data collection or drops zdr stops the check", () => {
    for (const bad of [{ ...ANT_ZDR, allow_fallbacks: true }, { ...ANT_ZDR, data_collection: "allow" }, { ...ANT_ZDR, zdr: false }, { ...ANT_ZDR, only: [] }]) {
      expect(() => trainsOnPrompts(LING, DEV, { [LING]: bad as never }), JSON.stringify(bad)).toThrow(/ZDR routing/);
    }
  });
  it("Baidu ernie, dots and Gemini stay training=true, in development too", () => {
    for (const id of [ERNIE, DOTS, GEMINI]) expect(trainsOnPrompts(id, DEV), id).toBe(true);
    expect(NO_TRAINING_IF_ZDR).toEqual([LING]);
    expect(Object.keys(ZDR_ROUTED)).toEqual([LING]);
  });
  it("another inclusionAI model is still flagged: the exemption is per model, not per vendor", () => {
    expect(trainsOnPrompts("openrouter/inclusionai/ling-9-max:free", DEV)).toBe(true);
  });
});

describe("withZdrRouting", () => {
  it("adds the provider routing to generate and stream calls, overriding any caller routing and keeping other options", async () => {
    const seen: Array<{ id: string; o: Opts }> = [];
    const m = withZdrRouting(LING, fakeModel(LING, seen));
    await m.doGenerate({ prompt: "p", providerOptions: { openrouter: { provider: { order: ["other"] }, reasoning: { effort: "low" } }, openai: { reasoningEffort: "low" } } });
    await m.doStream({});
    expect(seen[0].o.providerOptions).toEqual({ openrouter: { provider: ANT_ZDR, reasoning: { effort: "low" } }, openai: { reasoningEffort: "low" } });
    expect(seen[0].o.prompt).toBe("p");
    expect(seen[1].o.providerOptions).toEqual({ openrouter: { provider: ANT_ZDR } });
  });
  it("returns any other model untouched", () => {
    const m = fakeModel(ERNIE, []);
    expect(withZdrRouting(ERNIE, m)).toBe(m);
  });
  it("keeps the class, getters and private fields of the wrapped model working", async () => {
    class Router {
      #id: string;
      constructor(id: string) { this.#id = id; }
      get modelId(): string { return this.#id; }
      seen: Opts[] = [];
      async doGenerate(o: Opts) { this.seen.push(o); return this.#id; }
      async doStream(o: Opts) { this.seen.push(o); return this.#id; }
    }
    const r = new Router(LING);
    const m = withZdrRouting(LING, r);
    expect(m).toBeInstanceOf(Router);
    expect(m.modelId).toBe(LING);
    expect(await m.doGenerate({})).toBe(LING);
    expect(r.seen[0].providerOptions?.openrouter?.provider).toEqual(ANT_ZDR);
  });
});

describe("the request options built for ling carry the routing", () => {
  const FREE_DEV = { MODEL_PROVIDER_MODE: "free", DEPLOY_ENV: "development", OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" };
  it("the strong chain sends the routing to ling and not to the links after it", async () => {
    const seen: Array<{ id: string; o: Opts }> = [];
    const fail = { statusCode: 503 };
    const make = (id: string) => (id === LING ? { ...fakeModel(id, seen), doGenerate: async (o: Opts) => { seen.push({ id, o }); throw Object.assign(new Error("x"), fail); } } : fakeModel(id, seen));
    const m = resolveModel(LING, FREE_DEV, (() => { throw new Error("no bedrock"); }) as never, make as never) as unknown as { doGenerate: (o: Opts) => Promise<unknown> };
    await m.doGenerate({});
    expect(seen.map((s) => s.id)).toEqual([LING, ERNIE]);
    expect(seen[0].o.providerOptions?.openrouter?.provider).toEqual(ANT_ZDR);
    expect(seen[1].o.providerOptions).toBeUndefined();
  });
  it("an explicit MODEL_STRONG override to ling (a one-model chain) carries it too", async () => {
    const seen: Array<{ id: string; o: Opts }> = [];
    const m = resolveModel(LING, { ...FREE_DEV, MODEL_STRONG: LING }, (() => { throw new Error("no bedrock"); }) as never, ((id: string) => fakeModel(id, seen)) as never) as unknown as { doStream: (o: Opts) => Promise<unknown> };
    await m.doStream({});
    expect(seen[0].o.providerOptions?.openrouter?.provider).toEqual(ANT_ZDR);
  });
  it("models:check probes ling through the same routing", async () => {
    const seen: Array<{ id: string; o: Opts }> = [];
    await makeRouterProbe((id) => fakeModel(id, seen) as never)(LING, new AbortController().signal);
    await makeRouterProbe((id) => fakeModel(id, seen) as never)(ERNIE, new AbortController().signal);
    expect(seen[0].o.providerOptions?.openrouter?.provider).toEqual(ANT_ZDR);
    expect(seen[1].o.providerOptions).toBeUndefined();
  });
});

describe("boot guard with ling unflagged", () => {
  // 10b: mid is the Gemma chain (training only), so it is pinned to Groq to leave strong as the chain under test.
  const STRONG_OPENROUTER = { MODEL_PROVIDER_MODE: "free", OPENROUTER_API_KEY: "o", GROQ_API_KEY: "g", MODEL_MID: "groq/openai/gpt-oss-120b", MODEL_JUDGE: "groq/openai/gpt-oss-20b", MODEL_VERIFIER: "groq/openai/gpt-oss-120b", MODEL_EVAL_JUDGE: "groq/openai/gpt-oss-20b", MODEL_VIS_JUDGE: "groq/openai/gpt-oss-20b" };
  it("in development ling is ZDR-routed, but its training fallbacks stop the default chain (F11); a one-entry ling or the opt-in boots", () => {
    expect(() => assertFreeOnly({ ...STRONG_OPENROUTER, ...DEV })).toThrow(/strong chain falls back to baidu, dots-studio, whose/);
    expect(() => assertFreeOnly({ ...STRONG_OPENROUTER, ...DEV, MODEL_STRONG: LING })).not.toThrow();
    expect(() => assertFreeOnly({ ...STRONG_OPENROUTER, ...DEV, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" })).not.toThrow();
  });
  it("outside development the strong chain still needs the opt-in", () => {
    expect(() => assertFreeOnly(STRONG_OPENROUTER)).toThrow(/strong chain would run only on inclusionai, baidu, dots-studio/);
  });
});
