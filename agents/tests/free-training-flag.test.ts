import { describe, expect, it } from "vitest";
import { assertFreeOnly, trainingFlagOn, trainingProvidersAllowed } from "../src/free-models";
import { assertBedrockOnly } from "../src/models";

const FLAG = { FREE_MODE_ALLOW_TRAINING_PROVIDERS: "true" };
const ALL = { MODEL_PROVIDER_MODE: "free", OPENROUTER_API_KEY: "k", GROQ_API_KEY: "k", GOOGLE_GENERATIVE_AI_API_KEY: "secret-gemini-value" };

describe("FREE_MODE_ALLOW_TRAINING_PROVIDERS is development only", () => {
  it("is allowed only with DEPLOY_ENV=development", () => {
    expect(trainingProvidersAllowed({ ...FLAG, DEPLOY_ENV: "development" })).toBe(true);
    expect(trainingProvidersAllowed({ DEPLOY_ENV: "development" })).toBe(false);
    expect(trainingProvidersAllowed({})).toBe(false);
    expect(trainingProvidersAllowed({ DEPLOY_ENV: "development", FREE_MODE_ALLOW_TRAINING_PROVIDERS: "1" })).toBe(false);
  });
  it("refuses the flag outside development (production, staging, unset), naming the variables only", () => {
    for (const DEPLOY_ENV of ["production", "staging", "", undefined]) {
      let msg = "";
      try { trainingProvidersAllowed({ ...FLAG, DEPLOY_ENV }); } catch (e) { msg = (e as Error).message; }
      expect(msg).toContain("FREE_MODE_ALLOW_TRAINING_PROVIDERS");
      expect(msg).toContain("DEPLOY_ENV=development");
    }
  });
  it("trainingFlagOn reads the flag without throwing", () => {
    expect(trainingFlagOn(FLAG)).toBe(true);
    expect(trainingFlagOn({ FREE_MODE_ALLOW_TRAINING_PROVIDERS: " true " })).toBe(true);
    expect(trainingFlagOn({})).toBe(false);
  });
  it("free-mode boot refuses the flag in production even when every chain would otherwise pass", () => {
    expect(() => assertFreeOnly({ ...ALL, ...FLAG, DEPLOY_ENV: "production" })).toThrow(/DEPLOY_ENV=development/);
    expect(() => assertFreeOnly({ ...ALL, ...FLAG, DEPLOY_ENV: "development" })).not.toThrow();
  });
  it("Bedrock-mode boot refuses the flag outside development too, so it cannot sit dormant in a prod env", () => {
    expect(() => assertBedrockOnly({ ...FLAG, DEPLOY_ENV: "production" })).toThrow(/FREE_MODE_ALLOW_TRAINING_PROVIDERS/);
    expect(() => assertBedrockOnly({ ...FLAG, DEPLOY_ENV: "development" })).not.toThrow();
    expect(() => assertBedrockOnly({})).not.toThrow();
  });
  it("never puts a key value in the refusal", () => {
    let msg = "";
    try { assertFreeOnly({ ...ALL, ...FLAG, DEPLOY_ENV: "production" }); } catch (e) { msg = (e as Error).message; }
    expect(msg).toMatch(/FREE_MODE_ALLOW_TRAINING_PROVIDERS/);
    expect(msg).not.toContain("secret-gemini-value");
  });
});
