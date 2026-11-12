import { describe, expect, it, vi } from "vitest";

vi.mock("../src/bedrock-model", async (orig) => {
  const m = await orig<typeof import("../src/bedrock-model")>();
  return { ...m, resolveModel: vi.fn(m.resolveModel) };
});

import { isBedrockModel, resolveModel } from "../src/bedrock-model";
import { createEnrichAgent } from "../src/enrich/extract";
import { createInsightAgents } from "../src/insights/agents";
import { createThemeLabeller } from "../src/insights/label";
import { requireModelKeys } from "../src/insights/preflight";
import { createQuoteMiner } from "../src/insights/quotes";
import { createJudgeAgent } from "../src/ledger/judge";
import { createClassifierAgent } from "../src/listener/classifier";
import { createHelloAgent } from "../src/mastra/agents/hello";
import { createRespondAgent, createInferAgent, createUnderstandAgent } from "../src/onboarding/agents";
import { createExtractorAgent } from "../src/brief/agents/extractor";
import { createSuggesterAgent } from "../src/brief/agents/suggester";
import { createPromptSuggesterAgent } from "../src/visibility/prompt-suggester";
import { assertEvalJudgeIndependent, assertJudgeIndependent, assertVerifierIndependent, DEFAULT_EVAL_JUDGE, DEFAULT_VERIFIER_MODEL, evalJudgeModel, familyOf, insightModel, modelFor, verifierModel } from "../src/models";
import { assertVisJudgeIndependent } from "../src/visibility/judge/real";

describe("Bedrock defaults per tier", () => {
  it("maps every tier to an authorized Bedrock model", () => {
    expect(modelFor("cheap", {})).toBe("bedrock/amazon.nova-lite-v1:0");
    expect(modelFor("mid", {})).toBe("bedrock/mistral.mistral-large-3-675b-instruct");
    expect(modelFor("strong", {})).toBe("bedrock/amazon.nova-pro-v1:0");
    expect(modelFor("judge", {})).toBe("bedrock/nvidia.nemotron-super-3-120b");
    expect(DEFAULT_VERIFIER_MODEL).toBe("bedrock/deepseek.v3.2");
    expect(DEFAULT_EVAL_JUDGE).toBe("bedrock/qwen.qwen3-next-80b-a3b");
    expect(verifierModel({})).toBe(DEFAULT_VERIFIER_MODEL);
    expect(evalJudgeModel({})).toBe(DEFAULT_EVAL_JUDGE);
    expect(insightModel({})).toBe(modelFor("mid", {}));
    for (const id of [modelFor("cheap", {}), modelFor("mid", {}), modelFor("strong", {}), modelFor("judge", {}), verifierModel({}), evalJudgeModel({})]) expect(isBedrockModel(id), id).toBe(true);
  });
  it("still lets any tier be overridden, including with a model from another platform", () => {
    expect(modelFor("cheap", { MODEL_CHEAP: "ollama-cloud/gpt-oss:20b" })).toBe("ollama-cloud/gpt-oss:20b");
    expect(verifierModel({ MODEL_VERIFIER: "bedrock/nvidia.nemotron-super-3-120b" })).toBe("bedrock/nvidia.nemotron-super-3-120b");
  });
});

describe("model family for Bedrock ids", () => {
  it("groups by who trained the model, with or without a profile prefix", () => {
    expect(familyOf("bedrock/amazon.nova-lite-v1:0")).toBe(familyOf("bedrock/amazon.nova-pro-v1:0"));
    expect(familyOf("bedrock/us.amazon.nova-pro-v1:0")).toBe(familyOf("bedrock/amazon.nova-pro-v1:0"));
    expect(familyOf("bedrock/mistral.mistral-large-3-675b-instruct")).toBe("mistral");
    expect(familyOf("bedrock/nvidia.nemotron-super-3-120b")).toBe("nvidia-nemotron");
    expect(familyOf("bedrock/deepseek.v3.2")).toBe("deepseek");
    expect(familyOf("bedrock/qwen.qwen3-next-80b-a3b")).toBe("alibaba-qwen");
    expect(familyOf("bedrock/amazon.nova-pro-v1:0")).not.toBe(familyOf("bedrock/mistral.mistral-large-3-675b-instruct"));
  });
  it("matches the same model family on another platform", () => {
    expect(familyOf("bedrock/nvidia.nemotron-super-3-120b")).toBe(familyOf("ollama-cloud/nemotron-3-super"));
    expect(familyOf("bedrock/openai.gpt-oss-120b-1:0")).toBe(familyOf("ollama-cloud/gpt-oss:120b"));
    expect(familyOf("bedrock/google.gemma-3-27b-it")).toBe(familyOf("ollama-cloud/gemma4:31b"));
    expect(familyOf("bedrock/mistral.mistral-large-3-675b-instruct")).toBe(familyOf("ollama-cloud/mistral-large-4"));
    expect(familyOf("bedrock/deepseek.v3.2")).toBe(familyOf("ollama-cloud/deepseek-v4.1-flash"));
  });
});

describe("independence rules hold for the defaults", () => {
  it("the detector, the eval judge, the Verifier and the visibility judge all pass", () => {
    expect(() => assertJudgeIndependent({})).not.toThrow();
    expect(() => assertEvalJudgeIndependent({})).not.toThrow();
    expect(() => assertVerifierIndependent({})).not.toThrow();
    expect(() => assertVisJudgeIndependent({})).not.toThrow();
  });
  it("still refuse a Bedrock model from the same family as a generator", () => {
    expect(() => assertVerifierIndependent({ MODEL_VERIFIER: "bedrock/mistral.mistral-large-3-675b-instruct" })).toThrow(/different model family/);
    expect(() => assertJudgeIndependent({ MODEL_JUDGE: "bedrock/amazon.nova-micro-v1:0" })).toThrow(/different model family/);
    expect(() => assertEvalJudgeIndependent({ MODEL_EVAL_JUDGE: "bedrock/nvidia.nemotron-nano-3-30b" })).toThrow(/detector/);
  });
});

describe("preflight for Bedrock models", () => {
  it("asks for AWS credentials, and for the Ollama key only when an Ollama model is used", () => {
    expect(() => requireModelKeys(["bedrock/amazon.nova-lite-v1:0"], {})).toThrow(/AWS credentials/);
    expect(() => requireModelKeys(["bedrock/amazon.nova-lite-v1:0"], { AWS_PROFILE: "dev" })).not.toThrow();
    expect(() => requireModelKeys(["bedrock/amazon.nova-lite-v1:0"], { AWS_ACCESS_KEY_ID: "a", AWS_SECRET_ACCESS_KEY: "b" })).not.toThrow();
    expect(() => requireModelKeys(["bedrock/amazon.nova-lite-v1:0", "ollama-cloud/gpt-oss:20b"], { AWS_PROFILE: "dev" })).toThrow(/OLLAMA_API_KEY/);
  });
});

describe("resolveModel passes through anything that is not a bedrock/ string", () => {
  it("returns an object model untouched", () => {
    const obj = { modelId: "x", provider: "p", specificationVersion: "v4" } as never;
    expect(resolveModel(obj)).toBe(obj);
  });
});

describe("every agent resolves a bedrock/ model", () => {
  const NOVA = "bedrock/amazon.nova-lite-v1:0";
  const NEMO = "bedrock/nvidia.nemotron-super-3-120b";
  const resolver = vi.mocked(resolveModel);
  const resolved = (build: () => unknown, ...ids: string[]) => {
    resolver.mockClear();
    build();
    for (const id of ids) expect(resolver).toHaveBeenCalledWith(id);
  };
  it.each([
    ["enrichment extractor", () => createEnrichAgent(NOVA), [NOVA]],
    ["onboarding understand (plain)", () => createUnderstandAgent(NOVA), [NOVA]],
    ["onboarding understand (guarded): the model and the detector", () => createUnderstandAgent(NOVA, { guarded: { detectorModel: NEMO } }), [NOVA, NEMO]],
    ["onboarding respond", () => createRespondAgent(NOVA), [NOVA]],
    ["onboarding infer", () => createInferAgent(NOVA), [NOVA]],
    ["listener classifier", () => createClassifierAgent(NOVA), [NOVA]],
    ["visibility prompt suggester", () => createPromptSuggesterAgent(NOVA), [NOVA]],
    ["Brief extractor: the model and the detector", () => createExtractorAgent(NOVA, NEMO), [NOVA, NEMO]],
    ["Brief suggester", () => createSuggesterAgent(NOVA), [NOVA]],
    ["ledger judge", () => createJudgeAgent(NOVA), [NOVA]],
    ["quote miner", () => createQuoteMiner(NOVA, async () => new Set<string>()), [NOVA]],
    ["insight agents", () => createInsightAgents(NOVA, { knownIds: async () => new Set<string>(), tools: {} as never }), [NOVA]],
    ["theme labeller", () => createThemeLabeller(NOVA, async () => new Set<string>()), [NOVA]],
    ["hello agent", () => createHelloAgent(NOVA), [NOVA]],
  ] as [string, () => unknown, string[]][])("%s", (_name, build, ids) => resolved(build, ...ids));
});
