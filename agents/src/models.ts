/**
 * One place that maps a tier to a hosted model (router string). Swapping a model is a config change.
 * Ids checked against @mastra/core provider-registry.json on 2026-11-05. Judge must use a different
 * provider than every generator tier (01-architecture.md 6.4).
 */
export type Tier = "cheap" | "mid" | "strong" | "judge";
type Env = Record<string, string | undefined>;

const DEFAULTS: Record<Tier, string> = {
  cheap: "ollama-cloud/gpt-oss:20b", // suggester, short forgiving tasks (heavy hidden reasoning: do not use for extraction)
  mid: "ollama-cloud/gpt-oss:120b", // extractor
  strong: "ollama-cloud/nemotron-3-ultra", // verifier-grade work (slow, high quality)
  judge: "ollama-cloud/gemma4:31b", // injection detector: runs on every page, so fast and token-light
};
/** The eval judge is a separate setting: it must differ in family from the extractor and the detector. */
export const DEFAULT_EVAL_JUDGE = "ollama-cloud/nemotron-3-ultra";

export function modelFor(tier: Tier, env: Env = process.env): string {
  return env[`MODEL_${tier.toUpperCase()}`]?.trim() || DEFAULTS[tier];
}

export const evalJudgeModel = (env: Env = process.env): string => env.MODEL_EVAL_JUDGE?.trim() || DEFAULT_EVAL_JUDGE;

export const providerOf = (modelId: string): string => modelId.split("/")[0];

/**
 * Model family = who trained it, which is what independence is about. Two models on the same platform can still be independent
 * (gpt-oss vs gemma vs nemotron); two models from one family should not check each other.
 */
export function familyOf(modelId: string): string {
  const name = (modelId.split("/").pop() ?? modelId).toLowerCase();
  const known: Array<[RegExp, string]> = [
    [/^gpt-oss/, "openai-oss"], [/^gemma/, "google-gemma"], [/^gemini/, "google-gemini"], [/^nemotron/, "nvidia-nemotron"],
    [/^deepseek/, "deepseek"], [/^kimi/, "moonshot-kimi"], [/^glm/, "zhipu-glm"], [/^mistral/, "mistral"], [/^minimax/, "minimax"],
    [/^beam/, "beam-unknown"], [/^claude/, "anthropic"], [/^llama/, "meta-llama"], [/^qwen/, "alibaba-qwen"],
  ];
  for (const [re, fam] of known) if (re.test(name)) return fam;
  return `${providerOf(modelId)}:${name.split(/[-:]/)[0]}`;
}

/** The injection detector must come from a different family than every model that generates text it protects. */
export function assertJudgeIndependent(env: Env = process.env): void {
  const judge = familyOf(modelFor("judge", env));
  for (const t of ["cheap", "mid", "strong"] as const) {
    if (familyOf(modelFor(t, env)) === judge) {
      throw new Error(`The judge must use a different model family than the generator (${t} shares "${judge}")`);
    }
  }
}

/** The eval judge must differ from the extractor (mid, cheap) and from the detector, or they share blind spots. */
export function assertEvalJudgeIndependent(env: Env = process.env): void {
  const ej = familyOf(evalJudgeModel(env));
  for (const [name, id] of [["extractor (mid)", modelFor("mid", env)], ["suggester (cheap)", modelFor("cheap", env)], ["insight modes", insightModel(env)], ["detector", modelFor("judge", env)]] as const) {
    if (familyOf(id) === ej) throw new Error(`The eval judge must use a different model family than the ${name} ("${ej}")`);
  }
}

/** D12 (decided 2026-11-07): Cohere Embed v4 on Bedrock at 1024 dimensions. The pgvector column is vector(1024). Changing either means re-embedding. */
export const EMBED_DIM = 1024;
export const embedModelId = (env: Env = process.env): string => env.EMBED_MODEL?.trim() || "cohere.embed-v4:0";

/** The Verifier's support judge (P02). Backup judge from 6.4.1: fast and clean JSON; the slower Ultra stays the eval judge. */
export const DEFAULT_VERIFIER_MODEL = "ollama-cloud/nemotron-3-super";
export const verifierModel = (env: Env = process.env): string => env.MODEL_VERIFIER?.trim() || DEFAULT_VERIFIER_MODEL;

/**
 * The model of the insight mode agents (segments, objections, explore). Defaults to MODEL_MID; the Brief extractor keeps MODEL_MID.
 * Tested value: ollama-cloud/gemma4:31b (eval run B, 04-build-order.md finding 70); gpt-oss:120b did not produce valid citations in explore.
 */
export const insightModel = (env: Env = process.env): string => env.MODEL_INSIGHT?.trim() || modelFor("mid", env);

/** The company-enrichment extractor (brick 5c). It writes evidence the Verifier may cite, so it is held to the same independence rule as the insight agents. */
export const enrichModel = (env: Env = process.env): string => insightModel(env);

/** The judge of a claim must not share a family with the models that write claims (cheap, mid and the insight model), or they share blind spots. */
export function assertVerifierIndependent(env: Env = process.env): void {
  const fam = familyOf(verifierModel(env));
  for (const [name, id] of [["cheap", modelFor("cheap", env)], ["mid", modelFor("mid", env)], ["insight", insightModel(env)], ["enrich", enrichModel(env)]] as const) {
    if (familyOf(id) === fam) throw new Error(`The verifier must use a different model family than the generator (${name} shares "${fam}")`);
  }
}
