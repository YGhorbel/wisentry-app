import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFallbackModel, GENERATE_MS, generateMsFromEnv, isFallbackError, STREAM_START_MS, streamStartMsFromEnv } from "../src/fallback-model";
import { resolveModel } from "../src/bedrock-model";
import { modelFor } from "../src/models";

const err = (o: Record<string, unknown>) => Object.assign(new Error("x"), o);
type Member = { modelId: string; doGenerate: (o: unknown) => Promise<unknown>; doStream: (o: unknown) => Promise<unknown> };
const member = (id: string, calls: string[], fail?: unknown): Member => ({
  modelId: id,
  doGenerate: async () => { calls.push(id); if (fail) throw fail; return { from: id }; },
  doStream: async () => { calls.push(id); if (fail) throw fail; return { from: id }; },
});

describe("isFallbackError", () => {
  it("moves on for 429, 5xx, timeouts, a dead id (404, 410) and a too-large request (413) only", () => {
    expect(isFallbackError(err({ statusCode: 429 }))).toBe(true);
    expect(isFallbackError(err({ statusCode: 503 }))).toBe(true);
    expect(isFallbackError(err({ status: 500 }))).toBe(true);
    expect(isFallbackError(err({ name: "TimeoutError" }))).toBe(true);
    expect(isFallbackError(err({ code: "ETIMEDOUT" }))).toBe(true);
    expect(isFallbackError(err({ statusCode: 404 }))).toBe(true);
    expect(isFallbackError(err({ statusCode: 410 }))).toBe(true);
    expect(isFallbackError(err({ statusCode: 413 }))).toBe(true);
    expect(isFallbackError(err({ statusCode: 400 }))).toBe(false);
    expect(isFallbackError(err({ statusCode: 422 }))).toBe(false);
    expect(isFallbackError(new Error("schema validation failed"))).toBe(false);
  });
});

describe("createFallbackModel", () => {
  const mk = (ms: Member[], log: unknown[] = []) => createFallbackModel(ms.map((m) => ({ id: m.modelId, model: m as never })), (e) => log.push(e)) as unknown as Member;
  it("falls back on a 429 and on a 5xx, in generate and in stream", async () => {
    const calls: string[] = [];
    const m = mk([member("a/x", calls, err({ statusCode: 429 })), member("b/y", calls, err({ statusCode: 502 })), member("c/z", calls)]);
    expect(await m.doGenerate({})).toEqual({ from: "c/z" });
    expect(await m.doStream({})).toEqual({ from: "c/z" });
    expect(calls).toEqual(["a/x", "b/y", "c/z", "a/x", "b/y", "c/z"]);
  });
  it("skips a dead model (404) and one whose stream never starts, and logs their class", async () => {
    const calls: string[] = [], log: unknown[] = [];
    const hang: Member = { modelId: "h/x", doGenerate: async () => ({}), doStream: () => { calls.push("h/x"); return new Promise(() => {}); } };
    const m = createFallbackModel([member("a/x", calls, err({ statusCode: 404 })), hang, member("c/z", calls)].map((x) => ({ id: x.modelId, model: x as never })), (e) => log.push(e), { streamStartMs: 20 }) as unknown as Member;
    expect(await m.doStream({})).toEqual({ from: "c/z" });
    expect(calls).toEqual(["a/x", "h/x", "c/z"]);
    expect(log).toEqual([{ provider: "a", model: "x", errorClass: "unavailable" }, { provider: "h", model: "x", errorClass: "timeout" }]);
  });
  it("passes a linked abort signal to each member and does not fall back when the caller aborts", async () => {
    const calls: string[] = [];
    const parent = new AbortController();
    const seen: AbortSignal[] = [];
    const waits: Member = { modelId: "w/x", doGenerate: async () => ({}), doStream: (o) => { calls.push("w/x"); const s = (o as { abortSignal: AbortSignal }).abortSignal; seen.push(s); return new Promise((_, rej) => s.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))); } };
    const m = createFallbackModel([waits, member("c/z", calls)].map((x) => ({ id: x.modelId, model: x as never })), () => {}, { streamStartMs: 5000 }) as unknown as Member;
    const p = m.doStream({ abortSignal: parent.signal });
    parent.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toEqual(["w/x"]);
    expect(seen[0]).not.toBe(parent.signal);
  });
  it("does not fall back on a 400: the error is thrown and the next member is never called", async () => {
    const calls: string[] = [];
    const m = mk([member("a/x", calls, err({ statusCode: 400 })), member("b/y", calls)]);
    await expect(m.doGenerate({})).rejects.toMatchObject({ statusCode: 400 });
    expect(calls).toEqual(["a/x"]);
  });
  it("throws the last error when every member fails", async () => {
    const calls: string[] = [];
    const m = mk([member("a/x", calls, err({ statusCode: 429 })), member("b/y", calls, err({ statusCode: 503 }))]);
    await expect(m.doGenerate({})).rejects.toMatchObject({ statusCode: 503 });
  });
  it("logs only provider, model, error class, never the message or the options", async () => {
    const calls: string[] = [], log: unknown[] = [];
    const secret = Object.assign(new Error("prompt: my secret idea sk-123"), { statusCode: 429 });
    const m = mk([member("groq/llama-3.3-70b-versatile", calls, secret), member("b/y", calls)], log);
    await m.doGenerate({ prompt: "my secret idea" });
    expect(JSON.stringify(log)).not.toMatch(/secret|sk-123/);
    expect(log[0]).toMatchObject({ provider: "groq", model: "llama-3.3-70b-versatile", errorClass: "rate_limit" });
  });
});

describe("createFallbackModel generate timeout", () => {
  afterEach(() => { vi.unstubAllEnvs(); });
  type Seen = { signal?: AbortSignal };
  // A head whose doGenerate never settles on its own; it only rejects when its signal aborts, as a real fetch would.
  const hangingGenerate = (calls: string[], seen: Seen): Member => ({
    modelId: "h/x",
    doStream: async () => ({ from: "h/x" }),
    doGenerate: (o) => {
      calls.push("h/x");
      const s = (o as { abortSignal: AbortSignal }).abortSignal;
      seen.signal = s;
      return new Promise((_, rej) => s.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" }))));
    },
  });
  const chain = (ms: Member[], log: unknown[], opts: Record<string, number>) => createFallbackModel(ms.map((m) => ({ id: m.modelId, model: m as never })), (e) => log.push(e), opts) as unknown as Member;

  it("aborts a head whose generate hangs after the per-link timeout and returns the next model's result", async () => {
    const calls: string[] = [], log: unknown[] = [], seen: Seen = {};
    const m = chain([hangingGenerate(calls, seen), member("c/z", calls)], log, { generateMs: 20 });
    const started = Date.now();
    expect(await m.doGenerate({})).toEqual({ from: "c/z" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(calls).toEqual(["h/x", "c/z"]);
    expect(seen.signal?.aborted).toBe(true);
    expect(seen.signal?.reason).toMatchObject({ name: "TimeoutError" });
    expect(log).toEqual([{ provider: "h", model: "x", errorClass: "timeout" }]);
  }, 2000);
  it("still falls through when a hung member ignores its abort signal", async () => {
    const calls: string[] = [];
    const deaf: Member = { modelId: "d/x", doStream: async () => ({}), doGenerate: () => { calls.push("d/x"); return new Promise(() => {}); } };
    const m = chain([deaf, member("c/z", calls)], [], { generateMs: 20 });
    expect(await m.doGenerate({})).toEqual({ from: "c/z" });
    expect(calls).toEqual(["d/x", "c/z"]);
  }, 2000);
  it("lets the caller's abort cancel a hung generate without trying the next member", async () => {
    const calls: string[] = [], seen: Seen = {};
    const parent = new AbortController();
    const m = chain([hangingGenerate(calls, seen), member("c/z", calls)], [], { generateMs: 5000 });
    const p = m.doGenerate({ abortSignal: parent.signal });
    parent.abort();
    await expect(p).rejects.toMatchObject({ name: "AbortError" });
    expect(calls).toEqual(["h/x"]);
    expect(seen.signal).not.toBe(parent.signal);
    expect(seen.signal?.aborted).toBe(true);
  });
  it("does not let the generate timeout cut a stream: a slow stream start keeps its own timer", async () => {
    const calls: string[] = [];
    const slowStart: Member = { modelId: "s/x", doGenerate: async () => ({}), doStream: () => { calls.push("s/x"); return new Promise((r) => setTimeout(() => r({ from: "s/x" }), 60)); } };
    const m = chain([slowStart, member("c/z", calls)], [], { generateMs: 10, streamStartMs: 5000 });
    expect(await m.doStream({})).toEqual({ from: "s/x" });
    expect(calls).toEqual(["s/x"]);
  });
  it("falls through on a stream start timeout even when the member rejects with its own AbortError once aborted", async () => {
    const calls: string[] = [];
    const s: Member = { modelId: "s/x", doGenerate: async () => ({}), doStream: (o) => { calls.push("s/x"); const sig = (o as { abortSignal: AbortSignal }).abortSignal; return new Promise((_, rej) => sig.addEventListener("abort", () => rej(Object.assign(new Error("aborted"), { name: "AbortError" })))); } };
    const m = chain([s, member("c/z", calls)], [], { streamStartMs: 20 });
    expect(await m.doStream({})).toEqual({ from: "c/z" });
  }, 2000);
  it("reads FALLBACK_GENERATE_TIMEOUT_MS when no generateMs option is given", async () => {
    vi.stubEnv("FALLBACK_GENERATE_TIMEOUT_MS", "20");
    const calls: string[] = [], seen: Seen = {};
    const m = chain([hangingGenerate(calls, seen), member("c/z", calls)], [], {});
    expect(await m.doGenerate({})).toEqual({ from: "c/z" });
  }, 2000);
  it("refuses a bad FALLBACK_GENERATE_TIMEOUT_MS when it builds a chain", () => {
    vi.stubEnv("FALLBACK_GENERATE_TIMEOUT_MS", "soon");
    expect(() => chain([member("a/x", [])], [], {})).toThrow(/FALLBACK_GENERATE_TIMEOUT_MS must be a positive integer/);
  });
  it("reads GUIDE_STREAM_START_TIMEOUT_MS when no streamStartMs option is given", async () => {
    vi.stubEnv("GUIDE_STREAM_START_TIMEOUT_MS", "20");
    const calls: string[] = [];
    const hang: Member = { modelId: "h/x", doGenerate: async () => ({}), doStream: () => { calls.push("h/x"); return new Promise(() => {}); } };
    const m = chain([hang, member("c/z", calls)], [], {});
    const started = Date.now();
    expect(await m.doStream({})).toEqual({ from: "c/z" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(calls).toEqual(["h/x", "c/z"]);
  }, 2000);
  it("refuses a bad GUIDE_STREAM_START_TIMEOUT_MS when it builds a chain with no streamStartMs option", () => {
    vi.stubEnv("GUIDE_STREAM_START_TIMEOUT_MS", "soon");
    expect(() => chain([member("a/x", [])], [], {})).toThrow(/GUIDE_STREAM_START_TIMEOUT_MS must be a positive integer/);
  });
});

describe("createFallbackModel abort listeners", () => {
  const chain = (ms: Member[]) => createFallbackModel(ms.map((m) => ({ id: m.modelId, model: m as never })), () => {}, { streamStartMs: 5000, generateMs: 5000 }) as unknown as Member;
  const listeners = (s: AbortSignal) => getEventListeners(s, "abort").length;
  it("leaves no abort listener on the caller's signal after successful generate and stream calls", async () => {
    const parent = new AbortController();
    const m = chain([member("a/x", [])]);
    for (let i = 0; i < 5; i++) {
      await m.doGenerate({ abortSignal: parent.signal });
      await m.doStream({ abortSignal: parent.signal });
    }
    expect(listeners(parent.signal)).toBe(0);
  });
  it("leaves no abort listener after a call that fell back or failed", async () => {
    const parent = new AbortController();
    const m = chain([member("a/x", [], err({ statusCode: 429 })), member("c/z", [])]);
    await m.doGenerate({ abortSignal: parent.signal });
    await m.doStream({ abortSignal: parent.signal });
    const bad = chain([member("a/x", [], err({ statusCode: 400 }))]);
    await expect(bad.doGenerate({ abortSignal: parent.signal })).rejects.toMatchObject({ statusCode: 400 });
    expect(listeners(parent.signal)).toBe(0);
  });
});

describe("createFallbackModel with a member that throws synchronously", () => {
  afterEach(() => { vi.useRealTimers(); });
  const chain = (ms: Member[]) => createFallbackModel(ms.map((m) => ({ id: m.modelId, model: m as never })), () => {}, { streamStartMs: 5000, generateMs: 5000 }) as unknown as Member;
  const listeners = (s: AbortSignal) => getEventListeners(s, "abort").length;
  // Not async: the error is thrown before any promise exists, as a provider that validates its options eagerly would.
  const syncThrow = (id: string, calls: string[], fail: unknown): Member => ({
    modelId: id,
    doGenerate: () => { calls.push(id); throw fail; },
    doStream: () => { calls.push(id); throw fail; },
  });
  it.each(["doGenerate", "doStream"] as const)("%s falls through to the next member and leaves no listener or timer behind", async (method) => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const parent = new AbortController();
    const m = chain([syncThrow("a/x", calls, err({ statusCode: 429 })), member("c/z", calls)]);
    expect(await m[method]({ abortSignal: parent.signal })).toEqual({ from: "c/z" });
    expect(calls).toEqual(["a/x", "c/z"]);
    expect(listeners(parent.signal)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
  it.each(["doGenerate", "doStream"] as const)("%s fails fast on a synchronous 400 and leaves no listener or timer behind", async (method) => {
    vi.useFakeTimers();
    const calls: string[] = [];
    const parent = new AbortController();
    const m = chain([syncThrow("a/x", calls, err({ statusCode: 400 })), member("c/z", calls)]);
    await expect(m[method]({ abortSignal: parent.signal })).rejects.toMatchObject({ statusCode: 400 });
    expect(calls).toEqual(["a/x"]);
    expect(listeners(parent.signal)).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("generateMsFromEnv (FALLBACK_GENERATE_TIMEOUT_MS)", () => {
  it("defaults to 20000 ms when unset or blank", () => {
    expect(GENERATE_MS).toBe(20_000);
    expect(generateMsFromEnv({})).toBe(20_000);
    expect(generateMsFromEnv({ FALLBACK_GENERATE_TIMEOUT_MS: " " })).toBe(20_000);
  });
  it("reads a positive integer override", () => {
    expect(generateMsFromEnv({ FALLBACK_GENERATE_TIMEOUT_MS: "4000" })).toBe(4000);
  });
  it.each(["0", "-5", "1.5", "abc", "1e3", "99999999999999999999"])("rejects %j with an error that names the setting", (v) => {
    expect(() => generateMsFromEnv({ FALLBACK_GENERATE_TIMEOUT_MS: v })).toThrow(/FALLBACK_GENERATE_TIMEOUT_MS must be a positive integer/);
  });
});

describe("resolveModel in free mode", () => {
  const env = { MODEL_PROVIDER_MODE: "free", GROQ_API_KEY: "k", HF_TOKEN: "k", OLLAMA_API_KEY: "k", OPENROUTER_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k" };
  it("builds the tier chain through the router factory, skipping providers without a key, and never calls Bedrock", () => {
    const made: string[] = [];
    const bedrock = () => { throw new Error("bedrock must not be called"); };
    const { GROQ_API_KEY: _g, ...noGroq } = env;
    const m = resolveModel(modelFor("cheap", noGroq), noGroq, bedrock as never, (id: string) => { made.push(id); return { modelId: id } as never; });
    expect(made.length).toBeGreaterThan(0);
    expect(made.some((id) => id.startsWith("groq/"))).toBe(false);
    expect(m).toBeDefined();
  });
  it("resolves a paid override-only id (#164: Hugging Face) as a single model, and refuses a dead id", () => {
    const made: string[] = [];
    resolveModel("huggingface/Qwen/Qwen3.6-27B", env, (() => { throw new Error("bedrock must not be called"); }) as never, (id: string) => { made.push(id); return { modelId: id } as never; });
    expect(made).toEqual(["huggingface/Qwen/Qwen3.6-27B"]);
    expect(() => resolveModel("openrouter/thinkingmachines/inkling-2-small:free", env)).toThrow(/allowlist/);
  });
  it("refuses a non-allowlisted string in free mode and a free string in bedrock mode", () => {
    expect(() => resolveModel("groq/not-listed", env)).toThrow(/allowlist/);
    expect(() => resolveModel("groq/llama-3.3-70b-versatile", {})).toThrow(/Amazon Bedrock only/);
  });
  it("passes GUIDE_STREAM_START_TIMEOUT_MS to the chain: a member that never starts gives way after that many ms", async () => {
    const made: string[] = [];
    const hang = { modelId: "hang", doGenerate: async () => ({}), doStream: () => new Promise(() => {}) };
    const router = (id: string) => { made.push(id); return (made.length === 1 ? hang : { modelId: id, doGenerate: async () => ({ from: id }), doStream: async () => ({ from: id }) }) as never; };
    const m = resolveModel(modelFor("cheap", env), { ...env, GUIDE_STREAM_START_TIMEOUT_MS: "20" }, (() => { throw new Error("bedrock must not be called"); }) as never, router) as unknown as Member;
    const started = Date.now();
    expect(await m.doStream({})).toEqual({ from: made[1] });
    expect(Date.now() - started).toBeLessThan(1000);
  }, 2000);
  it("refuses a bad GUIDE_STREAM_START_TIMEOUT_MS when it builds a chain", () => {
    expect(() => resolveModel(modelFor("cheap", env), { ...env, GUIDE_STREAM_START_TIMEOUT_MS: "soon" }, undefined, (id: string) => ({ modelId: id }) as never)).toThrow(/GUIDE_STREAM_START_TIMEOUT_MS must be a positive integer/);
  });
});

describe("streamStartMsFromEnv (GUIDE_STREAM_START_TIMEOUT_MS)", () => {
  it("defaults to 20000 ms when unset or blank", () => {
    expect(STREAM_START_MS).toBe(20_000);
    expect(streamStartMsFromEnv({})).toBe(20_000);
    expect(streamStartMsFromEnv({ GUIDE_STREAM_START_TIMEOUT_MS: "  " })).toBe(20_000);
  });
  it("reads a positive integer override", () => {
    expect(streamStartMsFromEnv({ GUIDE_STREAM_START_TIMEOUT_MS: "45000" })).toBe(45_000);
    expect(streamStartMsFromEnv({ GUIDE_STREAM_START_TIMEOUT_MS: " 1 " })).toBe(1);
  });
  it.each(["0", "-5", "1.5", "abc", "20s", "1e3", "0x10", "Infinity", "99999999999999999999"])("rejects %j with an error that names the setting", (v) => {
    expect(() => streamStartMsFromEnv({ GUIDE_STREAM_START_TIMEOUT_MS: v })).toThrow(/GUIDE_STREAM_START_TIMEOUT_MS must be a positive integer/);
  });
});
