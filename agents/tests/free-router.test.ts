import { describe, expect, it } from "vitest";
import { createMemoryUsageCounter, dayOf } from "../src/free-router/counter";
import { FREE_PROVIDERS, dailyCapOf, isAllowedRouterModel } from "../src/free-router/providers";
import { FreeProvidersExhaustedError, createFreeRouter, isQuotaError, type FreeRouterEvent } from "../src/free-router/router";

const KEYS = { GROQ_API_KEY: "k-groq", MISTRAL_API_KEY: "k-mistral", OPENROUTER_API_KEY: "k-or", GOOGLE_GENERATIVE_AI_API_KEY: "k-gem", NVIDIA_API_KEY: "k-nv" };
const DEV = { ...KEYS, DEPLOY_ENV: "development", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" };
const err = (fields: Record<string, unknown>, message = "boom") => Object.assign(new Error(message), fields);

/** Fake models: each id answers `{ from: id }` unless `fail[id]` holds an error (or a list used one per call). No network. */
function fakes(fail: Record<string, unknown | unknown[]> = {}) {
  const calls: string[] = [];
  const made: string[] = [];
  const makeModel = (id: string) => {
    made.push(id);
    const call = async () => {
      calls.push(id);
      const f = fail[id];
      const e = Array.isArray(f) ? f.shift() : f;
      if (e) throw e;
      return { from: id };
    };
    return { doGenerate: call, doStream: call };
  };
  return { calls, made, makeModel };
}

function setup(env: Record<string, string | undefined>, fail: Record<string, unknown | unknown[]> = {}, start = "2026-11-19T10:00:00Z") {
  const f = fakes(fail);
  const log: FreeRouterEvent[] = [];
  const clock = { t: new Date(start).getTime() };
  const counter = createMemoryUsageCounter();
  const router = createFreeRouter({ env, counter, makeModel: f.makeModel, now: () => new Date(clock.t), log: (e) => log.push(e) });
  const ask = (publicText = false) => router.run((m) => m.doGenerate({}) as Promise<{ from: string }>, { publicText });
  return { ...f, log, clock, counter, router, ask };
}

const G = "groq/openai/gpt-oss-120b", M = "mistral/mistral-small-latest", O = "openrouter/recursive/flint-v1.0:free", GEM = "google/gemini-3.8-flash", NV = "nvidia/nvidia/nemotron-3-ultra-550b-a55b";
const R429 = () => err({ statusCode: 429 });

describe("free router: order and eligibility", () => {
  it("tries Groq, then Mistral, then OpenRouter :free, then Gemini (dev), then NVIDIA (publicText) on rate limits", async () => {
    const s = setup(DEV, { [G]: R429(), [M]: R429(), [O]: R429(), [GEM]: R429() });
    expect(await s.ask(true)).toEqual({ from: NV });
    expect(s.calls).toEqual([G, M, O, GEM, NV]);
  });
  it("starts with Groq when it answers", async () => {
    const s = setup(DEV);
    expect(await s.ask()).toEqual({ from: G });
    expect(s.calls).toEqual([G]);
  });
  it("never sends a call to NVIDIA unless it is flagged publicText", async () => {
    const s = setup(DEV, { [G]: R429(), [M]: R429(), [O]: R429(), [GEM]: R429() });
    const e = await s.ask(false).catch((x) => x);
    expect(e).toBeInstanceOf(FreeProvidersExhaustedError);
    expect(s.calls).not.toContain(NV);
    expect(e.skipped).toContainEqual({ provider: "nvidia", reason: "public_text_only" });
  });
  it("Gemini joins only when DEPLOY_ENV=development", async () => {
    const s = setup({ ...KEYS, MISTRAL_TRAINING_OFF: "true", DEPLOY_ENV: "production" }, { [G]: R429(), [M]: R429(), [O]: R429() });
    const e = await s.ask(true).then(() => null, (x) => x);
    expect(e).toBeNull(); // NVIDIA answers the public call
    expect(s.calls).toEqual([G, M, O, NV]);
    const s2 = setup({ ...KEYS, MISTRAL_TRAINING_OFF: "true" }, { [G]: R429(), [M]: R429(), [O]: R429() });
    const e2 = await s2.ask(false).catch((x) => x);
    expect(e2.skipped).toContainEqual({ provider: "google", reason: "dev_only" });
    expect(s2.made).not.toContain(GEM);
  });
  it("skips a provider whose key is missing", async () => {
    const { GROQ_API_KEY: _g, ...noGroq } = DEV;
    const s = setup({ ...noGroq, GROQ_API_KEY: "  " });
    expect(await s.ask()).toEqual({ from: M });
    expect(s.made).not.toContain(G);
  });
  it("skips training providers (Mistral, Gemini) without the opt-in; MISTRAL_TRAINING_OFF=true clears Mistral", async () => {
    const env = { ...KEYS, DEPLOY_ENV: "development" };
    const s = setup(env, { [G]: R429(), [O]: R429() });
    const e = await s.ask().catch((x) => x);
    expect(e.skipped).toEqual(expect.arrayContaining([{ provider: "mistral", reason: "trains_on_prompts" }, { provider: "google", reason: "trains_on_prompts" }]));
    expect(s.calls).toEqual([G, O]);
    const s2 = setup({ ...env, MISTRAL_TRAINING_OFF: "true" }, { [G]: R429() });
    expect(await s2.ask()).toEqual({ from: M });
  });
  it("refuses to build when the training opt-in is set outside development", () => {
    expect(() => createFreeRouter({ env: { ...KEYS, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", DEPLOY_ENV: "production" }, makeModel: fakes().makeModel })).toThrow(/DEPLOY_ENV=development/);
  });
});

describe("free router: errors", () => {
  it("a 429 moves on and cools the provider down for retry-after (60 s by default)", async () => {
    const s = setup(DEV, { [G]: [err({ statusCode: 429, responseHeaders: { "retry-after": "5" } })] });
    expect(await s.ask()).toEqual({ from: M });
    expect(await s.ask()).toEqual({ from: M }); // Groq is cooling down: not called
    expect(s.calls).toEqual([G, M, M]);
    s.clock.t += 6_000;
    expect(await s.ask()).toEqual({ from: G });
    const t = setup(DEV, { [G]: [R429()] });
    await t.ask();
    t.clock.t += 59_000;
    await t.ask();
    t.clock.t += 2_000;
    await t.ask();
    expect(t.calls).toEqual([G, M, M, G]);
  });
  it("a quota error moves on and keeps the provider off for the rest of the UTC day", async () => {
    const s = setup(DEV, { [G]: [err({ statusCode: 429 }, "Rate limit reached for model on requests per day (RPD)")] }, "2026-11-19T23:00:00Z");
    expect(await s.ask()).toEqual({ from: M });
    s.clock.t += 30 * 60_000; // 23:30, same day, cooldown long gone
    expect(await s.ask()).toEqual({ from: M });
    s.clock.t += 60 * 60_000; // 00:30 next UTC day
    expect(await s.ask()).toEqual({ from: G });
    expect(s.calls).toEqual([G, M, M, G]);
  });
  it("classifies quota errors: 402, per-day and insufficient_quota markers; a per-minute limit is only a rate limit", () => {
    expect(isQuotaError(err({ statusCode: 402 }))).toBe(true);
    expect(isQuotaError(err({ statusCode: 429 }, "Rate limit exceeded: free-models-per-day"))).toBe(true);
    expect(isQuotaError(err({ statusCode: 429, responseBody: '{"error":{"status":"RESOURCE_EXHAUSTED","message":"GenerateRequestsPerDayPerProjectPerModel-FreeTier"}}' }))).toBe(true);
    expect(isQuotaError(err({ statusCode: 429, data: { error: { code: "insufficient_quota" } } }))).toBe(true);
    expect(isQuotaError(err({ statusCode: 429 }, "Quota exceeded for metric GenerateRequestsPerMinutePerProjectPerModel-FreeTier"))).toBe(false);
    expect(isQuotaError(err({ statusCode: 429 }))).toBe(false);
    expect(isQuotaError(err({ statusCode: 400 }, "daily"))).toBe(false);
  });
  it("a 5xx or a timeout moves on without cooling down", async () => {
    const s = setup(DEV, { [G]: [err({ statusCode: 503 }), err({ code: "ETIMEDOUT" })] });
    expect(await s.ask()).toEqual({ from: M });
    expect(await s.ask()).toEqual({ from: M });
    expect(await s.ask()).toEqual({ from: G });
  });
  it("a 400 or any other error is thrown at once and the next provider is never called", async () => {
    const s = setup(DEV, { [G]: err({ statusCode: 400 }) });
    await expect(s.ask()).rejects.toMatchObject({ statusCode: 400 });
    expect(s.calls).toEqual([G]);
  });
  it("throws a typed error when every free provider is exhausted, listing reasons only, never keys or messages", async () => {
    const s = setup(DEV, { [G]: err({ statusCode: 429 }, "sk-secret my idea"), [M]: err({ statusCode: 402 }), [O]: err({ statusCode: 500 }), [GEM]: err({ code: "ETIMEDOUT" }), [NV]: R429() });
    const e = await s.ask(true).catch((x) => x);
    expect(e).toBeInstanceOf(FreeProvidersExhaustedError);
    expect(e.code).toBe("free_providers_exhausted");
    expect(e.skipped).toEqual([
      { provider: "groq", reason: "rate_limited" }, { provider: "mistral", reason: "quota_exhausted" }, { provider: "openrouter", reason: "server_error" },
      { provider: "google", reason: "timeout" }, { provider: "nvidia", reason: "rate_limited" },
    ]);
    const text = JSON.stringify({ m: e.message, s: e.skipped, log: s.log });
    for (const secret of ["sk-secret", "my idea", ...Object.values(KEYS)]) expect(text).not.toContain(secret);
  });
  it("throws the typed error with no attempt when no provider has a key", async () => {
    const s = setup({});
    const e = await s.ask(true).catch((x) => x);
    expect(e).toBeInstanceOf(FreeProvidersExhaustedError);
    expect(e.skipped.map((x: { reason: string }) => x.reason)).toEqual(["missing_key", "missing_key", "missing_key", "dev_only", "missing_key"]);
    expect(s.calls).toEqual([]);
  });
  it("only ever builds free-tier ids: nothing outside the five free providers is reachable", async () => {
    const s = setup(DEV, { [G]: R429(), [M]: R429(), [O]: R429(), [GEM]: R429(), [NV]: R429() });
    await s.ask(true).catch(() => null);
    expect(s.made.every((id) => /^(groq|mistral|openrouter|google|nvidia)\//.test(id))).toBe(true);
    expect(s.made.filter((id) => id.startsWith("openrouter/")).every((id) => id.endsWith(":free"))).toBe(true);
  });
  it("logs provider, model and outcome only", async () => {
    const s = setup(DEV, { [G]: err({ statusCode: 429 }, "prompt: secret idea") });
    await s.ask();
    expect(s.log[0]).toEqual({ provider: "groq", model: "openai/gpt-oss-120b", outcome: "rate_limited" });
    expect(JSON.stringify(s.log)).not.toMatch(/secret|idea|k-groq/);
  });
});

describe("free router: daily counter", () => {
  const ONLY_OR = { OPENROUTER_API_KEY: "k" };
  it("OpenRouter :free stops after 50 requests a UTC day, then comes back the next day", async () => {
    const s = setup(ONLY_OR);
    for (let i = 0; i < 50; i++) expect(await s.ask()).toEqual({ from: O });
    const e = await s.ask().catch((x) => x);
    expect(e).toBeInstanceOf(FreeProvidersExhaustedError);
    expect(e.skipped).toContainEqual({ provider: "openrouter", reason: "daily_cap" });
    expect(await s.counter.count("openrouter", "2026-11-19")).toBe(50);
    s.clock.t += 24 * 3600_000;
    expect(await s.ask()).toEqual({ from: O });
  });
  it("holds the cap under concurrent calls", async () => {
    const s = setup(ONLY_OR);
    const results = await Promise.allSettled(Array.from({ length: 60 }, () => s.ask()));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(50);
  });
  it("moves to the next provider at the cap, and counts every provider", async () => {
    const s = setup({ ...DEV, FREE_DAILY_CAP_GROQ: "2" });
    const got = [await s.ask(), await s.ask(), await s.ask()];
    expect(got.map((g) => g.from)).toEqual([G, G, M]);
    expect(await s.counter.count("groq", "2026-11-19")).toBe(2);
    expect(await s.counter.count("mistral", "2026-11-19")).toBe(1);
  });
  it("FREE_DAILY_CAP_<PROVIDER> overrides a cap; a bad value fails loudly", () => {
    const or = FREE_PROVIDERS.find((p) => p.id === "openrouter")!;
    expect(dailyCapOf(or, {})).toBe(50);
    expect(dailyCapOf(or, { FREE_DAILY_CAP_OPENROUTER: "10" })).toBe(10);
    expect(dailyCapOf(or, { FREE_DAILY_CAP_OPENROUTER: "0" })).toBe(0);
    expect(() => dailyCapOf(or, { FREE_DAILY_CAP_OPENROUTER: "lots" })).toThrow(/FREE_DAILY_CAP_OPENROUTER/);
    expect(() => dailyCapOf(or, { FREE_DAILY_CAP_OPENROUTER: "-1" })).toThrow();
    expect(() => createFreeRouter({ env: { ...KEYS, FREE_DAILY_CAP_GROQ: "1.5" }, makeModel: fakes().makeModel })).toThrow(/FREE_DAILY_CAP_GROQ/);
  });
  it("the memory counter keys by UTC day and refuses at the cap without counting", async () => {
    const c = createMemoryUsageCounter();
    expect(dayOf(new Date("2026-11-19T23:59:59Z"))).toBe("2026-11-19");
    expect(await c.take("x", "d1", 1)).toBe(true);
    expect(await c.take("x", "d1", 1)).toBe(false);
    expect(await c.count("x", "d1")).toBe(1);
    expect(await c.take("x", "d2", 1)).toBe(true);
    await c.exhaust("y", "d1");
    expect(await c.take("y", "d1", undefined)).toBe(false);
    expect(await c.take("y", "d2", undefined)).toBe(true);
  });
});

describe("free router: providers and models", () => {
  it("every provider is internal_test_only, Gemini is dev only, NVIDIA is public text only and last", () => {
    expect(FREE_PROVIDERS.map((p) => p.id)).toEqual(["groq", "mistral", "openrouter", "google", "nvidia"]);
    expect(FREE_PROVIDERS.every((p) => p.terms === "internal_test_only")).toBe(true);
    expect(FREE_PROVIDERS.filter((p) => p.devOnly).map((p) => p.id)).toEqual(["google"]);
    expect(FREE_PROVIDERS.filter((p) => p.publicTextOnly).map((p) => p.id)).toEqual(["nvidia"]);
    expect(FREE_PROVIDERS.find((p) => p.id === "openrouter")!.dailyCap).toBe(50);
  });
  it("accepts model overrides only inside the provider's free tier", () => {
    const by = (id: string) => FREE_PROVIDERS.find((p) => p.id === id)!;
    expect(isAllowedRouterModel(by("openrouter"), "openrouter/liquid/lfm-3-1.7b:free")).toBe(true);
    expect(isAllowedRouterModel(by("openrouter"), "openrouter/anthropic/claude-sonnet-4.6")).toBe(false);
    expect(isAllowedRouterModel(by("openrouter"), "openrouter/xingchen-agi/xing4.0-29b-a4b:free")).toBe(false); // dead
    expect(isAllowedRouterModel(by("groq"), "groq/openai/gpt-oss-20b")).toBe(true);
    expect(isAllowedRouterModel(by("groq"), "groq/llama-3.3-70b-versatile")).toBe(false);
    expect(isAllowedRouterModel(by("groq"), "openai/gpt-oss-20b")).toBe(false);
    expect(isAllowedRouterModel(by("google"), "google/gemini-2.5-pro")).toBe(false);
    expect(isAllowedRouterModel(by("mistral"), "mistral/ministral-8b-latest")).toBe(true);
    expect(() => createFreeRouter({ env: KEYS, makeModel: fakes().makeModel, models: { openrouter: "openrouter/openai/gpt-5" } })).toThrow(/openrouter/);
  });
  it("an OpenRouter override that names a training vendor needs the opt-in", async () => {
    const f = fakes();
    const r = createFreeRouter({ env: { OPENROUTER_API_KEY: "k" }, makeModel: f.makeModel, models: { openrouter: "openrouter/google/gemma-4-31b-it:free" } });
    const e = (await r.run((m) => m.doGenerate({})).catch((x) => x)) as FreeProvidersExhaustedError;
    expect(e.skipped).toContainEqual({ provider: "openrouter", reason: "trains_on_prompts" });
  });
});

describe("free router: model()", () => {
  it("returns a model whose doGenerate and doStream walk the providers", async () => {
    const s = setup(DEV, { [G]: [R429(), R429()] });
    const m = s.router.model() as unknown as { doGenerate: (o: unknown) => Promise<unknown>; doStream: (o: unknown) => Promise<unknown>; modelId: string; specificationVersion: string };
    expect(m.specificationVersion).toBe("v2");
    expect(m.modelId).toBe([G, M, O, GEM].join(">"));
    expect(await m.doGenerate({})).toEqual({ from: M });
    expect(await m.doStream({})).toEqual({ from: M }); // Groq cooling down
    expect(s.calls).toEqual([G, M, M]);
    const pub = s.router.model({ publicText: true }) as unknown as { modelId: string };
    expect(pub.modelId.endsWith(NV)).toBe(true);
  });
});
