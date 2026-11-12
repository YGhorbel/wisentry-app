import { describe, expect, it } from "vitest";
import { BEDROCK_PREFIX, isBedrockModel, resolveModel } from "../src/bedrock-model";
import { BEDROCK_PRICES, costOf, priceFor } from "../src/visibility/eval/prices";
import { evaluateSet } from "../src/visibility/eval/run";
import { loadSet } from "../src/visibility/eval/set";
import { assertVisJudgeIndependent, visJudgeModel } from "../src/visibility/judge/real";
import type { MentionJudge } from "../src/visibility/judge/llm";

type Settings = { region?: string; credentialProvider?: unknown };
const fakeFactory = (calls: Settings[]) => (s: Settings) => { calls.push(s); return { languageModel: (id: string) => ({ modelId: id, provider: "amazon-bedrock", specificationVersion: "v4" }) }; };

describe("resolveModel", () => {
  it("refuses every model string that is not bedrock/ (full AWS)", () => {
    expect(() => resolveModel("ollama-cloud/nemotron-3-super")).toThrow(/Amazon Bedrock only/);
    expect(() => resolveModel("google/gemini-3.5-flash-lite")).toThrow(/Amazon Bedrock only/);
  });
  it("turns bedrock/<id> into a Bedrock language model, with the region from AWS_REGION or us-east-1", () => {
    const calls: Settings[] = [];
    const m = resolveModel("bedrock/amazon.nova-pro-v1:0", {}, fakeFactory(calls) as never) as unknown as { modelId: string };
    expect(m.modelId).toBe("amazon.nova-pro-v1:0");
    expect(calls[0].region).toBe("us-east-1");
    resolveModel("bedrock/amazon.nova-lite-v1:0", { AWS_REGION: "eu-west-1" }, fakeFactory(calls) as never);
    expect(calls[1].region).toBe("eu-west-1");
  });
  it("uses the standard credential chain, and the bearer token as is when one is set", () => {
    const calls: Settings[] = [];
    resolveModel("bedrock/amazon.nova-pro-v1:0", {}, fakeFactory(calls) as never);
    expect(typeof calls[0].credentialProvider).toBe("function");
    resolveModel("bedrock/amazon.nova-pro-v1:0", { AWS_BEARER_TOKEN_BEDROCK: "tok" }, fakeFactory(calls) as never);
    expect(calls[1].credentialProvider).toBeUndefined();
  });
  it("accepts an inference-profile id and refuses an empty one", () => {
    const m = resolveModel("bedrock/us.moonshotai.kimi-k3", {}, fakeFactory([]) as never) as unknown as { modelId: string };
    expect(m.modelId).toBe("us.moonshotai.kimi-k3");
    expect(() => resolveModel(BEDROCK_PREFIX, {}, fakeFactory([]) as never)).toThrow(/model id/);
  });
  it("recognises its own prefix only", () => {
    expect(isBedrockModel("bedrock/x.y")).toBe(true);
    expect(isBedrockModel("amazon-bedrock/x.y")).toBe(false);
    expect(isBedrockModel("ollama-cloud/x")).toBe(false);
  });
});

describe("judge vendor check with Bedrock ids", () => {
  const check = (m: string) => () => assertVisJudgeIndependent({ MODEL_VIS_JUDGE: m });
  it("accepts models from vendors that run no answer engine", () => {
    for (const m of ["bedrock/amazon.nova-pro-v1:0", "bedrock/amazon.nova-lite-v1:0", "bedrock/nvidia.nemotron-super-3-120b", "bedrock/mistral.mistral-large-3-675b-instruct", "bedrock/deepseek.v3.2", "bedrock/xai.grok-4.7"]) expect(check(m), m).not.toThrow();
  });
  it("refuses OpenAI, Anthropic, Google and Perplexity models on Bedrock, with or without a profile prefix", () => {
    for (const m of ["bedrock/openai.gpt-oss-120b-1:0", "bedrock/openai.gpt-6-sol", "bedrock/anthropic.claude-haiku-5-5", "bedrock/us.anthropic.claude-sonnet-5", "bedrock/google.gemma-3-27b-it", "bedrock/eu.google.gemma-3-12b-it", "bedrock/perplexity.sonar"]) expect(check(m), m).toThrow(/answer engine/);
  });
  it("reads the model from MODEL_VIS_JUDGE unchanged", () => {
    expect(visJudgeModel({ MODEL_VIS_JUDGE: "bedrock/amazon.nova-pro-v1:0" })).toBe("bedrock/amazon.nova-pro-v1:0");
  });
});

describe("prices", () => {
  it("has the five models priced from the AWS Pricing API (standard tier, us-east-1, 2026-11-11)", () => {
    expect(BEDROCK_PRICES["amazon.nova-lite-v1:0"]).toEqual({ inPerM: 0.06, outPerM: 0.24 });
    expect(BEDROCK_PRICES["amazon.nova-pro-v1:0"]).toEqual({ inPerM: 0.8, outPerM: 3.2 });
    expect(BEDROCK_PRICES["mistral.mistral-large-3-675b-instruct"]).toEqual({ inPerM: 0.5, outPerM: 1.5 });
    expect(BEDROCK_PRICES["nvidia.nemotron-super-3-120b"]).toEqual({ inPerM: 0.15, outPerM: 0.65 });
    expect(BEDROCK_PRICES["deepseek.v3.2"]).toEqual({ inPerM: 0.62, outPerM: 1.85 });
  });
  it("finds a price from a bedrock/ id, with or without a profile prefix", () => {
    expect(priceFor("bedrock/amazon.nova-pro-v1:0", {})).toEqual({ inPerM: 0.8, outPerM: 3.2 });
    expect(priceFor("bedrock/us.amazon.nova-pro-v1:0", {})).toEqual({ inPerM: 0.8, outPerM: 3.2 });
    expect(priceFor("ollama-cloud/nemotron-3-super", {})).toBeUndefined();
    expect(priceFor("bedrock/some.unknown-model", {})).toBeUndefined();
  });
  it("lets the environment set a price, and ignores bad values", () => {
    expect(priceFor("google/gemini-3.5-flash-lite", { VIS_PRICE_IN_PER_M: "0.1", VIS_PRICE_OUT_PER_M: "0.4" })).toEqual({ inPerM: 0.1, outPerM: 0.4 });
    expect(priceFor("google/x", { VIS_PRICE_IN_PER_M: "abc", VIS_PRICE_OUT_PER_M: "0.4" })).toBeUndefined();
  });
  it("computes dollars from token counts", () => {
    expect(costOf({ inputTokens: 120_000, outputTokens: 20_000 }, { inPerM: 0.8, outPerM: 3.2 })).toBeCloseTo(0.16, 6);
    expect(costOf({ inputTokens: 0, outputTokens: 0 }, { inPerM: 1, outPerM: 1 })).toBe(0);
  });
});

describe("evaluateSet usage", () => {
  it("adds up the tokens the judge reports", async () => {
    const set = loadSet(new URL("../fixtures/visibility/judge-set.jsonl", import.meta.url).pathname).slice(0, 4);
    const judge: MentionJudge = async (i) => ({ kind: "ok", usage: { inputTokens: 100, outputTokens: 30 }, model: "m", results: i.entities.map((e) => ({ key: e.key, verdict: "neutral" as const, passageId: null })) });
    const run = await evaluateSet(set, judge);
    expect(run.judgeCalls).toBeGreaterThan(0);
    expect(run.inputTokens).toBe(run.judgeCalls * 100);
    expect(run.outputTokens).toBe(run.judgeCalls * 30);
  });
});

import { DEFAULT_VIS_JUDGE_MODEL } from "../src/visibility/judge/real";

describe("default visibility judge model", () => {
  it("is Mistral Large 3 on Bedrock, chosen from the V2-e comparison (04 item 86)", () => {
    expect(DEFAULT_VIS_JUDGE_MODEL).toBe("bedrock/mistral.mistral-large-3-675b-instruct");
    expect(visJudgeModel({})).toBe(DEFAULT_VIS_JUDGE_MODEL);
  });
  it("no longer follows the Verifier model, and MODEL_VIS_JUDGE still overrides it", () => {
    expect(visJudgeModel({ MODEL_VERIFIER: "ollama-cloud/nemotron-3-super" })).toBe(DEFAULT_VIS_JUDGE_MODEL);
    expect(visJudgeModel({ MODEL_VIS_JUDGE: "bedrock/amazon.nova-lite-v1:0" })).toBe("bedrock/amazon.nova-lite-v1:0");
    expect(visJudgeModel({ MODEL_VIS_JUDGE: "   " })).toBe(DEFAULT_VIS_JUDGE_MODEL);
  });
  it("passes the judge-vendor check and has a price in the eval table", () => {
    expect(() => assertVisJudgeIndependent({})).not.toThrow();
    expect(priceFor(DEFAULT_VIS_JUDGE_MODEL, {})).toEqual({ inPerM: 0.5, outPerM: 1.5 });
  });
});
