import { describe, expect, it } from "vitest";
import { createFallbackModel, isFallbackError } from "../src/fallback-model";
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
  it("moves on for 429, 5xx and timeouts only", () => {
    expect(isFallbackError(err({ statusCode: 429 }))).toBe(true);
    expect(isFallbackError(err({ statusCode: 503 }))).toBe(true);
    expect(isFallbackError(err({ status: 500 }))).toBe(true);
    expect(isFallbackError(err({ name: "TimeoutError" }))).toBe(true);
    expect(isFallbackError(err({ code: "ETIMEDOUT" }))).toBe(true);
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
    expect(() => resolveModel("openrouter/xingchen-agi/xing4.0-29b-a4b:free", env)).toThrow(/allowlist/);
  });
  it("refuses a non-allowlisted string in free mode and a free string in bedrock mode", () => {
    expect(() => resolveModel("groq/not-listed", env)).toThrow(/allowlist/);
    expect(() => resolveModel("groq/llama-3.3-70b-versatile", {})).toThrow(/Amazon Bedrock only/);
  });
});
