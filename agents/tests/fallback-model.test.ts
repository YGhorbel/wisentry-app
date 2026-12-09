import { describe, expect, it } from "vitest";
import { createFallbackModel, isFallbackError, STREAM_START_MS, streamStartMsFromEnv } from "../src/fallback-model";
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
