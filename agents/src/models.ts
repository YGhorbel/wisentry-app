/**
 * One place that maps a tier to a hosted model (router string). Swapping a model is a config change.
 * Ids checked against @mastra/core provider-registry.json on 2026-11-05. Judge must use a different
 * provider than every generator tier (01-architecture.md 6.4).
 */
export type Tier = "cheap" | "mid" | "strong" | "judge";
type Env = Record<string, string | undefined>;

/**
 * Step Q (2026-11-16, 04-build-order.md item 124) changed three defaults after live comparisons: the writer (mid and insight) is Kimi K2.5, the Verifier is Mistral Large 3, the read-through (strong) is Claude Sonnet 4.6.
 * Defaults are Amazon Bedrock models (`bedrock/<model id>`, resolved in bedrock-model.ts; credentials are the founder's AWS session). Chosen 2026-11-11 from the
 * models authorized in us-east-1, one family per role so the independence rules below hold: generators are Amazon (cheap, strong) and Mistral (mid, insight);
 * the injection detector is NVIDIA; the Verifier is DeepSeek; the eval judge is Qwen. Only the visibility judge has been measured on Bedrock
 * (docs/agents-system/04-build-order.md item 86); every other tier is untested there until the accuracy replays are re-run (step Q).
 * Any tier can be set to another Bedrock id with MODEL_<TIER>. Full AWS is the default (2026-11-11): a non-Bedrock id fails at boot (assertBedrockOnly).
 */
const DEFAULTS: Record<Tier, string> = {
  cheap: "bedrock/amazon.nova-lite-v1:0", // suggester, classifier, short forgiving tasks
  mid: "bedrock/moonshotai.kimi-k2.5", // extractor, insight modes, report writers (step Q, item 124)
  strong: "bedrock/us.anthropic.claude-sonnet-4-6", // the report's single read-through (a different family from every writer and the Verifier)
  judge: "bedrock/nvidia.nemotron-super-3-120b", // injection detector: runs on every page, so fast and token-light
};
/** Every setting that names a model, with its environment variable. MODEL_VIS_JUDGE defaults to a Bedrock id in visibility/judge/real.ts. */
const MODEL_SETTINGS = ["MODEL_CHEAP", "MODEL_MID", "MODEL_STRONG", "MODEL_JUDGE", "MODEL_INSIGHT", "MODEL_VERIFIER", "MODEL_EVAL_JUDGE", "MODEL_VIS_JUDGE"] as const;

/** Full AWS (decided 2026-11-11): every model call goes through Amazon Bedrock. A setting that names another provider stops the process at boot, before any call. */
export function assertBedrockOnly(env: Env = process.env): void {
  for (const name of MODEL_SETTINGS) {
    const v = env[name]?.trim();
    if (v && !v.startsWith("bedrock/")) throw new Error(`${name} must be a bedrock/<model id>: models run on Amazon Bedrock only (got "${v}")`);
  }
}

/** The eval judge is a separate setting: it must differ in family from the extractor and the detector. */
export const DEFAULT_EVAL_JUDGE = "bedrock/qwen.qwen3-next-80b-a3b";

export function modelFor(tier: Tier, env: Env = process.env): string {
  return env[`MODEL_${tier.toUpperCase()}`]?.trim() || DEFAULTS[tier];
}

export const evalJudgeModel = (env: Env = process.env): string => env.MODEL_EVAL_JUDGE?.trim() || DEFAULT_EVAL_JUDGE;

export const providerOf = (modelId: string): string => modelId.split("/")[0];

/**
 * Model family = who trained it, which is what independence is about. Two models on the same platform can still be independent
 * (gpt-oss vs gemma vs nemotron); two models from one family should not check each other.
 */
const BEDROCK_VENDOR_FAMILY: Record<string, string> = {
  amazon: "amazon-nova", nvidia: "nvidia-nemotron", mistral: "mistral", deepseek: "deepseek", qwen: "alibaba-qwen", meta: "meta-llama",
  moonshotai: "moonshot-kimi", moonshot: "moonshot-kimi", zai: "zhipu-glm", minimax: "minimax", anthropic: "anthropic", xai: "xai", cohere: "cohere", ai21: "ai21",
};

export function familyOf(modelId: string): string {
  if (modelId.startsWith("bedrock/")) {
    // bedrock/<vendor>.<model>, optionally with an inference-profile region first (bedrock/us.amazon.nova-pro-v1:0). The vendor decides the family.
    const rest = modelId.slice("bedrock/".length).replace(/^(us|eu|apac|global)\./, "");
    const dot = rest.indexOf(".");
    const vendor = (dot < 0 ? rest : rest.slice(0, dot)).toLowerCase();
    const model = dot < 0 ? "" : rest.slice(dot + 1).toLowerCase();
    if (vendor === "openai") return model.startsWith("gpt-oss") ? "openai-oss" : "openai";
    if (vendor === "google") return model.startsWith("gemma") ? "google-gemma" : "google-gemini";
    return BEDROCK_VENDOR_FAMILY[vendor] ?? `bedrock:${vendor}`;
  }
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
  for (const [name, id] of [["extractor (mid)", modelFor("mid", env)], ["suggester (cheap)", modelFor("cheap", env)], ["insight modes", insightModel(env)], ["detector", modelFor("judge", env)], ["read-through (strong)", modelFor("strong", env)]] as const) {
    if (familyOf(id) === ej) throw new Error(`The eval judge must use a different model family than the ${name} ("${ej}")`);
  }
}

/** D12 (decided 2026-11-07): Cohere Embed v4 on Bedrock at 1024 dimensions. The pgvector column is vector(1024). Changing either means re-embedding. */
export const EMBED_DIM = 1024;
export const embedModelId = (env: Env = process.env): string => env.EMBED_MODEL?.trim() || "cohere.embed-v4:0";

/** The Verifier's support judge (P02). Backup judge from 6.4.1: fast and clean JSON; the slower Ultra stays the eval judge. */
export const DEFAULT_VERIFIER_MODEL = "bedrock/mistral.mistral-large-3-675b-instruct"; // step Q (item 124): 1 of 121 verified claims judged unsupported over three insights runs, against 13 of 168 for deepseek.v3.2; a family no writer uses
export const verifierModel = (env: Env = process.env): string => env.MODEL_VERIFIER?.trim() || DEFAULT_VERIFIER_MODEL;

/**
 * The model of the insight mode agents (segments, objections, explore). Defaults to MODEL_MID; the Brief extractor keeps MODEL_MID.
 * Earlier Ollama result (04-build-order.md finding 70): gemma4:31b shipped grounded claims, gpt-oss:120b did not produce valid citations in explore.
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

/** The report's single final read-through (brick 7): the strong tier, once per report. */
export const readthroughModel = (env: Env = process.env): string => modelFor("strong", env);

/**
 * The read-through edits text the section writers produced, and the Verifier already judged the claims: it must be a different family from the writers
 * (cheap, mid, insight, enrich) and from the Verifier, or they share blind spots.
 */
export function assertReadthroughIndependent(env: Env = process.env): void {
  const fam = familyOf(readthroughModel(env));
  for (const [name, id] of [["cheap", modelFor("cheap", env)], ["mid", modelFor("mid", env)], ["insight", insightModel(env)], ["enrich", enrichModel(env)], ["verifier", verifierModel(env)]] as const) {
    if (familyOf(id) === fam) throw new Error(`The read-through model must use a different family than the ${name} model ("${fam}")`);
  }
}
