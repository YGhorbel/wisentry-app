// Step 10a: a mixed chain (a non-training head, a training fallback) fails without the opt-in (F11, AC4), and a writer override that trains on prompts
// runs only in development (R2, AC3). Pure env checks: no model, no network.
import { describe, expect, it } from "vitest";
import { assertFreeOnly, assertNoSilentTraining, trainingVendors, WRITER_SETTINGS } from "../src/free-models";

const LING = "openrouter/inclusionai/ling-3.2-flash:free";
const GEMMA = "openrouter/google/gemma-4-31b-it:free";
// Every slot but strong is pinned to a Groq model that does not train, so only the strong default chain is left to judge.
const PINNED = {
  MODEL_PROVIDER_MODE: "free",
  OPENROUTER_API_KEY: "o",
  GROQ_API_KEY: "g",
  MODEL_JUDGE: "groq/openai/gpt-oss-20b",
  MODEL_VERIFIER: "groq/openai/gpt-oss-120b",
  MODEL_EVAL_JUDGE: "groq/openai/gpt-oss-20b",
  MODEL_VIS_JUDGE: "groq/openai/gpt-oss-20b",
};
const DEV = { ...PINNED, DEPLOY_ENV: "development" };
const PROD = { ...PINNED, DEPLOY_ENV: "production", MODEL_STRONG: "groq/openai/gpt-oss-120b" };

const message = (fn: () => void): string => {
  try { fn(); } catch (e) { return (e as Error).message; }
  return "";
};

describe("F11: a mixed chain does not silently fall back to a training provider", () => {
  it("trainingVendors lists the training vendors after the ZDR exemption, and nothing for a clean chain", () => {
    expect(trainingVendors([LING, "openrouter/baidu/ernie-5.5-flash-preview:free"], DEV)).toEqual(["baidu"]);
    expect(trainingVendors([LING], { DEPLOY_ENV: "production" })).toEqual(["inclusionai"]);
    expect(trainingVendors(["groq/openai/gpt-oss-20b", "openrouter/liquid/lfm-3-1.7b:free"], DEV)).toEqual([]);
  });

  it("in development, the strong chain (ZDR ling head, ernie and dots behind it) fails without the opt-in, naming the fallback vendors and both ways out", () => {
    const msg = message(() => assertFreeOnly(DEV));
    expect(msg).toContain("strong chain falls back to baidu, dots-studio");
    expect(msg).toContain("MODEL_STRONG");
    expect(msg).toContain("FREE_MODE_ALLOW_TRAINING_PROVIDERS=true (development only)");
    expect(msg).not.toContain("inclusionai"); // ling is exempt there, so it is not named as a fallback
  });

  it("passes with the opt-in in development, or with a one-entry MODEL_STRONG", () => {
    expect(() => assertFreeOnly({ ...DEV, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" })).not.toThrow();
    expect(() => assertFreeOnly({ ...DEV, MODEL_STRONG: LING })).not.toThrow();
  });

  it("a chain whose members all train keeps today's message", () => {
    expect(message(() => assertFreeOnly(PINNED))).toMatch(/strong chain would run only on inclusionai, baidu, dots-studio, whose/);
  });

  it("assertNoSilentTraining is the same check on its own", () => {
    expect(() => assertNoSilentTraining(DEV)).toThrow(/strong chain falls back to baidu/);
  });

  it("slots narrows the chain rule to the chains a caller runs; the default still checks every chain", () => {
    expect(() => assertNoSilentTraining(DEV, ["router"])).not.toThrow();
    expect(() => assertFreeOnly(DEV, ["router"])).not.toThrow();
    expect(() => assertNoSilentTraining(DEV, ["router", "strong"])).toThrow(/strong chain falls back to baidu/);
    expect(() => assertFreeOnly(DEV)).toThrow(/strong chain/);
  });

  it("slots never relaxes the writer rule or the opt-in rule", () => {
    expect(message(() => assertNoSilentTraining({ ...PROD, MODEL_MID: GEMMA }, ["router"]))).toContain("MODEL_MID");
    expect(() => assertFreeOnly({ ...PROD, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" }, ["router"])).toThrow(/development/);
  });
});

describe("R2: a writer override that trains on prompts runs only in development", () => {
  it("covers MODEL_MID and MODEL_INSIGHT", () => {
    expect([...WRITER_SETTINGS]).toEqual(["MODEL_MID", "MODEL_INSIGHT"]);
  });

  for (const setting of WRITER_SETTINGS) {
    it(`${setting} on OpenRouter Gemma fails outside development, with and without the opt-in`, () => {
      const msg = message(() => assertFreeOnly({ ...PROD, [setting]: GEMMA }));
      expect(msg).toContain(setting);
      expect(msg).toContain("google");
      expect(msg).toContain("DEPLOY_ENV=development");
      // The opt-in is refused outside development before anything else, so the writer rule must not depend on it.
      expect(() => assertNoSilentTraining({ ...PROD, [setting]: GEMMA, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" })).toThrow(new RegExp(setting));
      const { DEPLOY_ENV: _d, ...unset } = PROD;
      expect(() => assertFreeOnly({ ...unset, [setting]: GEMMA })).toThrow(new RegExp(setting));
    });

    it(`${setting} on OpenRouter Gemma passes in development with the opt-in`, () => {
      expect(() => assertFreeOnly({ ...DEV, [setting]: GEMMA, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" })).not.toThrow();
    });

    it(`${setting} on groq gpt-oss passes everywhere`, () => {
      expect(() => assertFreeOnly({ ...PROD, [setting]: "groq/openai/gpt-oss-120b" })).not.toThrow();
      expect(() => assertFreeOnly({ ...DEV, MODEL_STRONG: LING, [setting]: "groq/openai/gpt-oss-120b" })).not.toThrow();
    });
  }

  it("the writer rule runs before the opt-in check, so the opt-in never clears a training writer outside development", () => {
    // trainingProvidersAllowed throws on the flag outside development; the writer message must come first, naming the setting.
    const msg = message(() => assertNoSilentTraining({ ...PROD, MODEL_MID: GEMMA, FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" }));
    expect(msg).toContain("MODEL_MID");
    expect(msg).not.toContain("is refused: it is allowed only with DEPLOY_ENV=development. Unset it");
  });
});
