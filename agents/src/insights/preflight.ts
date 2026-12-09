import { awsCredentialsUsable, bedrockEmbedder, hasAwsCredentials, type Embedder } from "../ledger/embed";
import { isFreeMode } from "../free-models";
import { providerOf } from "../models";
import { assertNoBedrockInFreeMode, isFreeEvalModel } from "../evals/free-label";

/**
 * Checks for the live insight eval, run before any model is called. One clear line per failure, so a run that silently degraded
 * (no key, or an embedder that fails on every call) can never be mistaken for a good one.
 */
export type Preflight = { embedder?: Embedder; mode: "bedrock" | "filter-only"; note: string };

function requireBedrockIds(models: string[]): void {
  const other = models.find((m) => providerOf(m) !== "bedrock");
  if (other) throw new Error(`Models run on Amazon Bedrock only: "${other}" is not a bedrock/<model id>`);
}

/** #205: free mode runs evals on free models only. Bedrock ids are refused first, then any id that is not on the free allowlist. */
function requireFreeIds(models: string[], env: Record<string, string | undefined>): void {
  assertNoBedrockInFreeMode(models, env);
  const other = models.find((m) => !isFreeEvalModel(m));
  if (other) throw new Error(`MODEL_PROVIDER_MODE=free: eval needs free models; "${other}" is not on the free allowlist`);
}

/** Free mode: free ids only, no AWS lookup (#205). Bedrock mode: bedrock ids only, with AWS credentials. */
export function requireModelKeys(models: string[], env: Record<string, string | undefined> = process.env): void {
  if (isFreeMode(env)) return requireFreeIds(models, env);
  if (models.some((m) => providerOf(m) === "bedrock") && !hasAwsCredentials(env)) {
    throw new Error("AWS credentials are missing: a bedrock/ model needs your AWS session (sign in with your CLI, then set AWS_PROFILE and AWS_REGION)");
  }
  requireBedrockIds(models);
}

/**
 * MODEL_PROVIDER_MODE=free (A5): the same filter-only result whatever the AWS credentials, returned before any credential lookup, Bedrock
 * client or probe embed. Founder decision #205 (2026-11-19): live evals may run on free models for the alpha, within the caps, and every
 * result carries FREE_EVAL_LABEL (evals/free-label.ts). So in free mode free ids are accepted and Bedrock ids are refused.
 */
export async function preflight(
  env: Record<string, string | undefined>,
  models: string[],
  make: (env: Record<string, string | undefined>) => Embedder = bedrockEmbedder,
  usable: (env: Record<string, string | undefined>) => Promise<boolean> = awsCredentialsUsable,
): Promise<Preflight> {
  if (isFreeMode(env)) {
    requireFreeIds(models, env);
    return { mode: "filter-only", note: "MODEL_PROVIDER_MODE=free: filter-only run (no Bedrock embedder, no semantic search, no clustering)" };
  }
  requireModelKeys(models, env);
  if (!hasAwsCredentials(env)) return { mode: "filter-only", note: "AWS credentials not found: filter-only run (no semantic search, no clustering)" };
  if (!(await usable(env))) return { mode: "filter-only", note: "AWS credentials are configured but the provider chain cannot resolve them: filter-only run (no semantic search, no clustering)" };
  const embedder = make(env);
  try {
    const v = await embedder(["embedder probe"], "query");
    if (!v[0]?.length) throw new Error("empty vector");
  } catch {
    throw new Error("embedder failed, run is NOT semantic: one probe embed failed with the configured AWS credentials");
  }
  return { embedder, mode: "bedrock", note: "embedder: Bedrock (probe embed succeeded)" };
}

/** After the runs: if every themed run lost its embeddings, the numbers are not semantic and must not be reported as such. */
export function assertSemantic(runs: Array<{ counts: Record<string, number> }>): void {
  if (runs.length > 0 && runs.every((r) => (r.counts.embedFailed ?? 0) > 0)) throw new Error("embedder failed, run is NOT semantic: every run lost its embeddings");
}
