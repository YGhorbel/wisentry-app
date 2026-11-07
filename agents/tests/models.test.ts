import { describe, expect, it } from "vitest";
import { assertEvalJudgeIndependent, assertJudgeIndependent, assertVerifierIndependent, verifierModel, EMBED_DIM, embedModelId, evalJudgeModel, familyOf, modelFor, providerOf } from "../src/models";

describe("model tiers", () => {
  it("maps every tier to a router string", () => {
    for (const t of ["cheap", "mid", "strong", "judge"] as const) expect(modelFor(t, {})).toMatch(/^[a-z-]+\/.+/);
  });
  it("lets env override a tier", () => {
    expect(modelFor("cheap", { MODEL_CHEAP: "openrouter/x/y" })).toBe("openrouter/x/y");
    expect(evalJudgeModel({ MODEL_EVAL_JUDGE: "google/gemini-3.5-flash-lite" })).toBe("google/gemini-3.5-flash-lite");
  });
  it("defaults are valid: the detector and the eval judge are independent of the extractor", () => {
    expect(() => assertJudgeIndependent({})).not.toThrow();
    expect(() => assertEvalJudgeIndependent({})).not.toThrow();
  });
  it("uses the Ollama Cloud free models, one family per role", () => {
    expect(familyOf(modelFor("mid", {}))).toBe("openai-oss");
    expect(familyOf(modelFor("judge", {}))).toBe("google-gemma");
    expect(familyOf(evalJudgeModel({}))).toBe("nvidia-nemotron");
    expect(providerOf(modelFor("mid", {}))).toBe("ollama-cloud");
  });
});

describe("familyOf", () => {
  it("groups by who trained the model, not by platform", () => {
    expect(familyOf("ollama-cloud/gpt-oss:20b")).toBe(familyOf("ollama-cloud/gpt-oss:120b"));
    expect(familyOf("ollama-cloud/gemma4:31b")).toBe(familyOf("google/gemma-4-26b-a4b-it"));
    expect(familyOf("ollama-cloud/nemotron-3-nano:30b")).toBe(familyOf("ollama-cloud/nemotron-3-ultra"));
    expect(familyOf("ollama-cloud/gpt-oss:120b")).not.toBe(familyOf("ollama-cloud/gemma4:31b"));
    expect(familyOf("openrouter/anthropic/claude-x")).toBe("anthropic");
  });
});

describe("independence rules", () => {
  it("throws when the detector shares a family with a generator", () => {
    expect(() => assertJudgeIndependent({ MODEL_JUDGE: "ollama-cloud/gpt-oss:120b" })).toThrow(/different model family/);
  });
  it("throws when the eval judge shares a family with the extractor or the detector", () => {
    expect(() => assertEvalJudgeIndependent({ MODEL_EVAL_JUDGE: "ollama-cloud/gpt-oss:20b" })).toThrow(/extractor|suggester/);
    expect(() => assertEvalJudgeIndependent({ MODEL_EVAL_JUDGE: "ollama-cloud/gemma4:31b" })).toThrow(/detector/);
  });
  it("a different platform does not excuse the same family", () => {
    expect(() => assertEvalJudgeIndependent({ MODEL_EVAL_JUDGE: "openrouter/openai/gpt-oss-120b" })).toThrow();
  });
});

describe("embedding model (D12)", () => {
  it("defaults to Cohere Embed v4 at 1024 dimensions and can be overridden", () => {
    expect(embedModelId({})).toBe("cohere.embed-v4:0");
    expect(embedModelId({ EMBED_MODEL: " amazon.titan-embed-text-v2:0 " })).toBe("amazon.titan-embed-text-v2:0");
    expect(EMBED_DIM).toBe(1024);
  });
});

describe("verifier judge (P02)", () => {
  it("defaults to Nemotron Super, a different family from the claim generators", () => {
    expect(verifierModel({})).toBe("ollama-cloud/nemotron-3-super");
    expect(familyOf(verifierModel({}))).not.toBe(familyOf(modelFor("mid", {})));
    expect(() => assertVerifierIndependent({})).not.toThrow();
  });
  it("throws when the verifier shares a family with the cheap or mid generator", () => {
    expect(() => assertVerifierIndependent({ MODEL_VERIFIER: "ollama-cloud/gpt-oss:20b" })).toThrow(/different model family/);
    expect(() => assertVerifierIndependent({ MODEL_MID: "ollama-cloud/nemotron-3-nano:30b" })).toThrow(/mid/);
  });
});
