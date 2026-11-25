import { describe, expect, it } from "vitest";
import { assertFreeOnly } from "../src/free-models";

const ALL = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k" };
// Every other slot is covered by Groq, so only the strong chain ends up Gemini-only. Gemini runs in development only (2026-11-19).
const STRONG_GEMINI_ONLY = {
  MODEL_PROVIDER_MODE: "free",
  DEPLOY_ENV: "development",
  GROQ_API_KEY: "g",
  GOOGLE_GENERATIVE_AI_API_KEY: "secret-gemini-value",
  MODEL_JUDGE: "groq/openai/gpt-oss-20b",
  MODEL_VERIFIER: "groq/openai/gpt-oss-120b",
  MODEL_EVAL_JUDGE: "groq/openai/gpt-oss-20b",
  MODEL_VIS_JUDGE: "groq/openai/gpt-oss-20b",
};

describe("MR1b training-provider guard", () => {
  it("fails fast when the strong chain is Gemini alone, naming the vendor, the override and the opt-in, never a key value", () => {
    let msg = "";
    try { assertFreeOnly(STRONG_GEMINI_ONLY); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/strong/);
    expect(msg).toMatch(/google/);
    expect(msg).toContain("MODEL_STRONG");
    expect(msg).toContain("FREE_MODE_ALLOW_TRAINING_PROVIDERS");
    expect(msg).not.toContain("secret-gemini-value");
  });
  it("outside development OpenRouter does not clear strong: its :free strong links are flagged as training vendors too (2026-11-19)", () => {
    const { DEPLOY_ENV: _d, ...notDev } = STRONG_GEMINI_ONLY;
    let msg = "";
    try { assertFreeOnly({ ...notDev, OPENROUTER_API_KEY: "o" }); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/strong chain would run only on inclusionai, baidu, dots-studio, whose/); // google is not in it: Gemini runs in development only
  });
  it("in development the ZDR ling head no longer clears strong on its own: its fallbacks train (F11, step 10); a one-entry ling or the opt-in does", () => {
    const env = { ...STRONG_GEMINI_ONLY, OPENROUTER_API_KEY: "o" };
    expect(() => assertFreeOnly(env)).toThrow(/strong chain falls back to baidu, dots-studio, google, whose/);
    expect(() => assertFreeOnly({ ...env, MODEL_STRONG: "openrouter/inclusionai/ling-3.2-flash:free" })).not.toThrow();
    expect(() => assertFreeOnly({ ...env, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" })).not.toThrow();
  });
  it("#164: passes without the opt-in when every default chain left has a non-training link", () => {
    const env = { MODEL_PROVIDER_MODE: "free", OPENROUTER_API_KEY: "o", GROQ_API_KEY: "g", MODEL_STRONG: "groq/openai/gpt-oss-120b", MODEL_JUDGE: "groq/openai/gpt-oss-20b", MODEL_VERIFIER: "groq/openai/gpt-oss-120b", MODEL_VIS_JUDGE: "groq/openai/gpt-oss-20b" };
    expect(() => assertFreeOnly(env)).not.toThrow(); // liquid and recursive/cohere do not train (as far as #164 read)
  });
  it("passes with the opt-in set to true", () => {
    expect(() => assertFreeOnly({ ...STRONG_GEMINI_ONLY, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", DEPLOY_ENV: "development" })).not.toThrow();
  });
  it("rejects other opt-in values", () => {
    expect(() => assertFreeOnly({ ...STRONG_GEMINI_ONLY, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "1" })).toThrow(/FREE_MODE_ALLOW_TRAINING_PROVIDERS/);
  });
  it("without Gemini outside development, a strong chain with no key fails as missing, not as training", () => {
    const { DEPLOY_ENV: _d, ...prod } = STRONG_GEMINI_ONLY;
    expect(() => assertFreeOnly(prod)).toThrow(/no free provider key is set for strong/);
  });
  it("passes when MODEL_STRONG is an explicit choice, or with all keys and the opt-in", () => {
    expect(() => assertFreeOnly({ ...STRONG_GEMINI_ONLY, MODEL_STRONG: "google/gemini-3.8-flash" })).not.toThrow();
    expect(() => assertFreeOnly({ MODEL_PROVIDER_MODE: "free", ...ALL, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", DEPLOY_ENV: "development" })).not.toThrow();
  });
  it("#164: with all keys and no opt-in, boot stops: strong, judge, Verifier and visJudge hold training vendors only", () => {
    expect(() => assertFreeOnly({ MODEL_PROVIDER_MODE: "free", ...ALL })).toThrow(/FREE_MODE_ALLOW_TRAINING_PROVIDERS/);
  });
});
