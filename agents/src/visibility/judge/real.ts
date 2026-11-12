import { isBedrockModel, resolveModel } from "../../bedrock-model";
import { familyOf, providerOf, verifierModel } from "../../models";
import type { VisStore } from "../store";
import { createVisJudgeAgent, makeLlmJudge, type MentionJudge } from "./llm";
import { judgeAnswers, type JudgeRunDeps } from "./run";

type Env = Record<string, string | undefined>;
export const JUDGE_PROMPT_VERSION = "v1";

/** The mention judge model. Defaults to the Verifier's model, which already has to differ from the models that write text. */
export const visJudgeModel = (env: Env = process.env): string => env.MODEL_VIS_JUDGE?.trim() || verifierModel(env);

/** Who trained the model, as far as the four answer engines go. Gemma is Google's, gpt-oss is OpenAI's. */
function engineVendor(modelId: string): string | undefined {
  if (isBedrockModel(modelId)) {
    // bedrock/<vendor>.<model>, optionally with an inference-profile region first: bedrock/us.anthropic.claude-sonnet-5
    const v = modelId.slice("bedrock/".length).replace(/^(us|eu|apac|global)\./, "").split(".")[0].toLowerCase();
    return ["openai", "anthropic", "google", "perplexity"].includes(v) ? v : undefined;
  }
  const provider = providerOf(modelId).toLowerCase();
  const name = (modelId.split("/").pop() ?? modelId).toLowerCase();
  if (["openai", "anthropic", "google", "perplexity"].includes(provider)) return provider;
  if (/^(gpt|chatgpt|o\d)/.test(name)) return "openai";
  if (/^claude/.test(name)) return "anthropic";
  if (/^(gemini|gemma)/.test(name) || familyOf(modelId).startsWith("google")) return "google";
  if (/^(sonar|pplx)/.test(name)) return "perplexity";
  return undefined;
}

/** A judge must not share a vendor with the answer engines whose output it grades, or it favours its own kind. */
export function assertVisJudgeIndependent(env: Env = process.env): void {
  const model = visJudgeModel(env);
  const vendor = engineVendor(model);
  if (vendor) throw new Error(`The visibility judge must not come from an answer engine's vendor (${model} is from ${vendor})`);
}

/** The hook the run calls after asking: judges that run's pending answers. */
export function makeVisJudgeRun(deps: Omit<JudgeRunDeps, "signal">): (projectId: string, runId: string) => Promise<void> {
  return async (projectId, runId) => { await judgeAnswers(deps, projectId, runId); };
}

export function createRealVisJudge(store: VisStore, env: Env = process.env): { judgeRun: (projectId: string, runId: string) => Promise<void>; judge: MentionJudge; model: string } {
  assertVisJudgeIndependent(env);
  const model = visJudgeModel(env);
  const judge = makeLlmJudge(createVisJudgeAgent(resolveModel(model, env)), model);
  return { judge, model, judgeRun: makeVisJudgeRun({ store, judge, judgeVersion: `llm:${model}:${JUDGE_PROMPT_VERSION}`, judgeModel: model, judgeKind: "llm" }) };
}
