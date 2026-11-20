import { describe, expect, it } from "vitest";
import { assertFreeOnly } from "../src/free-models";

const ALL = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k" };
// Every other slot is covered by Groq, so only the strong chain ends up Gemini-only.
const STRONG_GEMINI_ONLY = {
  MODEL_PROVIDER_MODE: "free",
  GROQ_API_KEY: "g",
  GOOGLE_GENERATIVE_AI_API_KEY: "secret-gemini-value",
  MODEL_JUDGE: "groq/openai/gpt-oss-20b",
  MODEL_VERIFIER: "groq/openai/gpt-oss-120b",
  MODEL_EVAL_JUDGE: "groq/openai/gpt-oss-20b",
  MODEL_VIS_JUDGE: "groq/openai/gpt-oss-20b",
};

describe("MR1b training-provider guard", () => {
  it("fails fast when the strong chain is Gemini alone, naming the missing key, the provider and the opt-in, never a key value", () => {
    let msg = "";
    try { assertFreeOnly(STRONG_GEMINI_ONLY); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/strong/);
    expect(msg).toMatch(/google/);
    expect(msg).toContain("OPENROUTER_API_KEY");
    expect(msg).toContain("FREE_MODE_ALLOW_TRAINING_PROVIDERS");
    expect(msg).not.toContain("secret-gemini-value");
  });
  it("passes with the opt-in set to true", () => {
    expect(() => assertFreeOnly({ ...STRONG_GEMINI_ONLY, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" })).not.toThrow();
  });
  it("rejects other opt-in values", () => {
    expect(() => assertFreeOnly({ ...STRONG_GEMINI_ONLY, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "1" })).toThrow(/FREE_MODE_ALLOW_TRAINING_PROVIDERS/);
  });
  it("passes when OpenRouter precedes Gemini, or MODEL_STRONG is an explicit choice", () => {
    expect(() => assertFreeOnly({ MODEL_PROVIDER_MODE: "free", ...ALL })).not.toThrow();
    expect(() => assertFreeOnly({ ...STRONG_GEMINI_ONLY, MODEL_STRONG: "google/gemini-3.8-flash" })).not.toThrow();
  });
});
