import { describe, expect, it } from "vitest";
import { assertEvalJudgeIndependent, assertJudgeIndependent, assertVerifierIndependent, verifierModel, EMBED_DIM, embedModelId, evalJudgeModel, familyOf, modelFor, providerOf } from "../src/models";

/** The Ollama Cloud set the stack used before Bedrock. Tests that need a known set of families pin it, so they do not depend on the current defaults. */
const OLLAMA = {
  MODEL_CHEAP: "ollama-cloud/gpt-oss:20b",
  MODEL_MID: "ollama-cloud/gpt-oss:120b",
  MODEL_STRONG: "ollama-cloud/nemotron-3-ultra",
  MODEL_JUDGE: "ollama-cloud/gemma4:31b",
  MODEL_VERIFIER: "ollama-cloud/nemotron-3-super",
  MODEL_EVAL_JUDGE: "ollama-cloud/nemotron-3-ultra",
};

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
  it("the Ollama Cloud set, when pinned, is still one family per role", () => {
    expect(familyOf(modelFor("mid", OLLAMA))).toBe("openai-oss");
    expect(familyOf(modelFor("judge", OLLAMA))).toBe("google-gemma");
    expect(familyOf(evalJudgeModel(OLLAMA))).toBe("nvidia-nemotron");
    expect(providerOf(modelFor("mid", OLLAMA))).toBe("ollama-cloud");
  });
  it("the defaults are Bedrock models (see bedrock-tiers.test.ts for the exact ids)", () => {
    for (const t of ["cheap", "mid", "strong", "judge"] as const) expect(providerOf(modelFor(t, {}))).toBe("bedrock");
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
    expect(() => assertJudgeIndependent({ ...OLLAMA, MODEL_JUDGE: "ollama-cloud/gpt-oss:120b" })).toThrow(/different model family/);
  });
  it("throws when the eval judge shares a family with the extractor or the detector", () => {
    expect(() => assertEvalJudgeIndependent({ ...OLLAMA, MODEL_EVAL_JUDGE: "ollama-cloud/gpt-oss:20b" })).toThrow(/extractor|suggester/);
    expect(() => assertEvalJudgeIndependent({ ...OLLAMA, MODEL_EVAL_JUDGE: "ollama-cloud/gemma4:31b" })).toThrow(/detector/);
  });
  it("a different platform does not excuse the same family", () => {
    expect(() => assertEvalJudgeIndependent({ ...OLLAMA, MODEL_EVAL_JUDGE: "openrouter/openai/gpt-oss-120b" })).toThrow();
  });
  it("the pinned Ollama set is valid", () => {
    expect(() => assertJudgeIndependent(OLLAMA)).not.toThrow();
    expect(() => assertEvalJudgeIndependent({ ...OLLAMA, MODEL_EVAL_JUDGE: "ollama-cloud/kimi-k3" })).not.toThrow();
    expect(() => assertVerifierIndependent(OLLAMA)).not.toThrow();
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
  it("defaults to Mistral Large 3 on Bedrock, a different family from the claim generators", () => {
    expect(verifierModel({})).toBe("bedrock/mistral.mistral-large-3-675b-instruct");
    expect(familyOf(verifierModel({}))).not.toBe(familyOf(modelFor("mid", {})));
    expect(() => assertVerifierIndependent({})).not.toThrow();
  });
  it("throws when the verifier shares a family with the cheap or mid generator", () => {
    expect(() => assertVerifierIndependent({ ...OLLAMA, MODEL_VERIFIER: "ollama-cloud/gpt-oss:20b" })).toThrow(/different model family/);
    expect(() => assertVerifierIndependent({ ...OLLAMA, MODEL_MID: "ollama-cloud/nemotron-3-nano:30b" })).toThrow(/mid/);
  });
});

describe("assertBedrockOnly (full AWS)", () => {
  it("passes the defaults and Bedrock overrides, and stops on any other provider with the setting's name", async () => {
    const { assertBedrockOnly } = await import("../src/models");
    expect(() => assertBedrockOnly({})).not.toThrow();
    expect(() => assertBedrockOnly({ MODEL_MID: "bedrock/amazon.nova-pro-v1:0", MODEL_VIS_JUDGE: "bedrock/deepseek.v3.2" })).not.toThrow();
    expect(() => assertBedrockOnly({ MODEL_CHEAP: "ollama-cloud/gpt-oss:20b" })).toThrow(/^MODEL_CHEAP must be a bedrock\//);
    expect(() => assertBedrockOnly({ MODEL_EVAL_JUDGE: "google/gemini-3.5-flash-lite" })).toThrow(/MODEL_EVAL_JUDGE/);
    expect(() => assertBedrockOnly({ MODEL_VIS_JUDGE: "openrouter/x" })).toThrow(/MODEL_VIS_JUDGE/);
  });
});

describe("MODEL_INSIGHT", () => {
  it("falls back to MODEL_MID, and an override is used by the insight agents only", async () => {
    const { insightModel, modelFor } = await import("../src/models");
    expect(insightModel({ MODEL_MID: "bedrock/a-mid" })).toBe("bedrock/a-mid");
    expect(insightModel({})).toBe(modelFor("mid", {}));
    const env = { MODEL_CHEAP: "bedrock/amazon.nova-lite-v1:0", MODEL_MID: "bedrock/mistral.mistral-large-3-675b-instruct", MODEL_INSIGHT: "bedrock/amazon.nova-pro-v1:0", MODEL_VERIFIER: "bedrock/deepseek.v3.2" };
    expect(insightModel(env)).toBe("bedrock/amazon.nova-pro-v1:0");
    expect(modelFor("mid", env)).toBe("bedrock/mistral.mistral-large-3-675b-instruct"); // the Brief extractor and the other mid users keep MODEL_MID
    const { createRealInsightDeps } = await import("../src/insights/real");
    const deps = createRealInsightDeps({ pool: {} as never, env: { INSIGHTS_ENABLED: "1", ...env } })!;
    expect(await deps.agents.segments.getModel()).toMatchObject({ modelId: expect.stringContaining("nova-pro") });
    const { createRealBriefDeps } = await import("../src/brief/real");
    const brief = createRealBriefDeps({ pool: {} as never, env });
    expect(await brief.agents.extractor.getModel()).toMatchObject({ modelId: expect.stringContaining("mistral-large-3") }); // the Brief extractor is unchanged
    expect(await deps.labeller.getModel()).toMatchObject({ modelId: expect.stringContaining("nova-lite") });
  });
  it("refuses an insight model from the Verifier's family", async () => {
    const { assertVerifierIndependent } = await import("../src/models");
    expect(() => assertVerifierIndependent({ ...OLLAMA, MODEL_INSIGHT: "ollama-cloud/nemotron-3-ultra", MODEL_VERIFIER: "ollama-cloud/nemotron-3-super" })).toThrow(/insight shares/);
    expect(() => assertVerifierIndependent({ ...OLLAMA, MODEL_INSIGHT: "ollama-cloud/gemma4:31b", MODEL_VERIFIER: "ollama-cloud/nemotron-3-super" })).not.toThrow();
    const { createRealInsightDeps } = await import("../src/insights/real");
    expect(() => createRealInsightDeps({ pool: {} as never, env: { ...OLLAMA, INSIGHTS_ENABLED: "1", MODEL_INSIGHT: "ollama-cloud/nemotron-3-ultra" } })).toThrow(/different model family/);
  });
});
