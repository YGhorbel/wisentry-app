import { describe, expect, it } from "vitest";
import { assertFreeOnly } from "../src/free-models";

const ALL = { OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "k" };
// 10b (#275 test 13): strong, judge, evalJudge and visJudge are pinned to Groq and the Verifier is on its default (Groq Qwen), so only the mid chain
// is left Gemma-only: with no OpenRouter key it is Google's own gemma-4-31b-it, which runs in development only.
const MID_GEMMA_ONLY = {
  MODEL_PROVIDER_MODE: "free",
  DEPLOY_ENV: "development",
  GROQ_API_KEY: "g",
  GOOGLE_GENERATIVE_AI_API_KEY: "secret-gemini-value",
  MODEL_STRONG: "groq/openai/gpt-oss-120b",
  MODEL_JUDGE: "groq/openai/gpt-oss-20b",
  MODEL_EVAL_JUDGE: "groq/openai/gpt-oss-20b",
  MODEL_VIS_JUDGE: "groq/openai/gpt-oss-20b",
};

describe("MR1b training-provider guard", () => {
  it("fails fast when the mid chain is Gemma alone, naming the vendor, the override and the opt-in, never a key value", () => {
    let msg = "";
    try { assertFreeOnly(MID_GEMMA_ONLY); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/mid chain would run only on google, whose/);
    expect(msg).toContain("MODEL_MID");
    expect(msg).toContain("FREE_MODE_ALLOW_TRAINING_PROVIDERS");
    expect(msg).not.toContain("secret-gemini-value");
  });
  it("outside development OpenRouter does not clear mid: its :free Gemma links are flagged as training too", () => {
    const { DEPLOY_ENV: _d, ...notDev } = MID_GEMMA_ONLY;
    let msg = "";
    try { assertFreeOnly({ ...notDev, OPENROUTER_API_KEY: "o" }); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/mid chain would run only on google, whose/);
  });
  it("in development the ZDR ling head does not clear strong on its own: its fallbacks train (F11, step 10); a one-entry ling or the opt-in does", () => {
    const { MODEL_STRONG: _s, ...rest } = MID_GEMMA_ONLY;
    const env = { ...rest, OPENROUTER_API_KEY: "o", MODEL_MID: "groq/openai/gpt-oss-120b" };
    expect(() => assertFreeOnly(env)).toThrow(/strong chain falls back to baidu, dots-studio, whose/); // 10b: no Gemini last link any more
    expect(() => assertFreeOnly({ ...env, MODEL_STRONG: "openrouter/inclusionai/ling-3.2-flash:free" })).not.toThrow();
    expect(() => assertFreeOnly({ ...env, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" })).not.toThrow();
  });
  it("#164: passes without the opt-in when every default chain left has a non-training link", () => {
    const env = { MODEL_PROVIDER_MODE: "free", OPENROUTER_API_KEY: "o", GROQ_API_KEY: "g", MODEL_MID: "groq/openai/gpt-oss-120b", MODEL_STRONG: "groq/openai/gpt-oss-120b", MODEL_JUDGE: "groq/openai/gpt-oss-20b", MODEL_VIS_JUDGE: "groq/openai/gpt-oss-20b" };
    expect(() => assertFreeOnly(env)).not.toThrow(); // liquid, recursive/cohere and the Groq Qwen Verifier do not train (as far as #164 read)
  });
  it("13: MID_GEMMA_ONLY boots with the opt-in set to true", () => {
    expect(() => assertFreeOnly({ ...MID_GEMMA_ONLY, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" })).not.toThrow();
  });
  it("rejects other opt-in values", () => {
    expect(() => assertFreeOnly({ ...MID_GEMMA_ONLY, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "1" })).toThrow(/FREE_MODE_ALLOW_TRAINING_PROVIDERS/);
  });
  it("without Google's own API outside development, a mid chain with no key fails as missing, not as training", () => {
    const { DEPLOY_ENV: _d, ...prod } = MID_GEMMA_ONLY;
    expect(() => assertFreeOnly(prod)).toThrow(/no free provider key is set for mid/);
  });
  it("passes when MODEL_MID is an explicit choice in development, or with all keys and the opt-in", () => {
    expect(() => assertFreeOnly({ ...MID_GEMMA_ONLY, MODEL_MID: "google/gemma-4-31b-it" })).not.toThrow();
    expect(() => assertFreeOnly({ MODEL_PROVIDER_MODE: "free", ...ALL, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true", DEPLOY_ENV: "development" })).not.toThrow();
  });
  it("with all keys and no opt-in, boot stops: mid, strong, judge and visJudge hold training vendors only", () => {
    expect(() => assertFreeOnly({ MODEL_PROVIDER_MODE: "free", ...ALL })).toThrow(/FREE_MODE_ALLOW_TRAINING_PROVIDERS/);
  });
});
