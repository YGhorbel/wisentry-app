/**
 * One place that maps a tier to a hosted model (router string). Swapping a model is a config change.
 * Ids checked against @mastra/core provider-registry.json on 2026-11-05. Judge must use a different
 * provider than every generator tier (01-architecture.md 6.4).
 */
export type Tier = "cheap" | "mid" | "strong" | "judge";
type Env = Record<string, string | undefined>;

const DEFAULTS: Record<Tier, string> = {
  cheap: "ollama-cloud/gpt-oss:20b",
  mid: "ollama-cloud/gpt-oss:120b",
  strong: "ollama-cloud/deepseek-v4-pro",
  judge: "google/gemini-3.1-flash-lite",
};

export function modelFor(tier: Tier, env: Env = process.env): string {
  return env[`MODEL_${tier.toUpperCase()}`]?.trim() || DEFAULTS[tier];
}

export const providerOf = (modelId: string): string => modelId.split("/")[0];

export function assertJudgeIndependent(env: Env = process.env): void {
  const judge = providerOf(modelFor("judge", env));
  for (const t of ["cheap", "mid", "strong"] as const) {
    if (providerOf(modelFor(t, env)) === judge) {
      throw new Error(`The judge must use a different provider than the generator (${t} shares "${judge}")`);
    }
  }
}
