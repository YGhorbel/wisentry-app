import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import type { MastraModelConfig } from "@mastra/core/llm";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";
import { ModelRouterLanguageModel } from "@mastra/core/llm";
import { FREE_CHAINS, freeChain, isAllowedFreeModel, isFreeMode, isPaidOverrideModel, type FreeSlot } from "./free-models";
import { createFallbackModel, generateMsFromEnv, streamStartMsFromEnv } from "./fallback-model";
import { withZdrRouting } from "./zdr-routing";

/**
 * `bedrock/<model id>` names a text model on Amazon Bedrock, e.g. `bedrock/amazon.nova-pro-v1:0` (or an inference-profile id such as
 * `bedrock/us.moonshotai.kimi-k3`). Models run on Amazon Bedrock only (full AWS, 2026-11-11): any other model string is refused. A model object a test built is passed through.
 * Credentials are the standard Node chain (environment keys, profiles and SSO, container roles), never stored in this repo; a Bedrock bearer
 * token, when set, is used as is. The region is AWS_REGION, then us-east-1. Nothing is called here: the first request is the first charge.
 */
export const BEDROCK_PREFIX = "bedrock/";
export const isBedrockModel = (id: string): boolean => id.startsWith(BEDROCK_PREFIX);

type Env = Record<string, string | undefined>;
type Factory = typeof createAmazonBedrock;
type RouterFactory = (id: string) => MastraModelConfig;
const routerModel: RouterFactory = (id) => new ModelRouterLanguageModel(id as never) as unknown as MastraModelConfig;

const assertFreeId = (id: string): void => {
  if (!isAllowedFreeModel(id) && !isPaidOverrideModel(id)) throw new Error(`"${id}" is not in the free-model allowlist (src/free-models.ts)`);
};

/** Per-chain options. `generateMs` is how long one link's generate may run before the next is tried (a short-step caller such as the router). */
export type ChainOptions = { generateMs?: number };

/** An ordered free chain as one model: one id is that model, more ids become a fallback model. */
function buildChain(chain: string[], env: Env, makeRouter: RouterFactory, opts: ChainOptions = {}): MastraModelConfig {
  // A model with a ZDR routing (ling) sends it on every call, as a chain head, a later link or a one-model override.
  const make = (m: string): MastraModelConfig => withZdrRouting(m, makeRouter(m) as object) as MastraModelConfig;
  if (chain.length === 1) return make(chain[0]);
  // GUIDE_STREAM_START_TIMEOUT_MS and FALLBACK_GENERATE_TIMEOUT_MS cover every free chain, read from this env; a bad value stops the agent being built.
  const streamStartMs = streamStartMsFromEnv(env);
  const generateMs = opts.generateMs ?? generateMsFromEnv(env);
  return createFallbackModel(chain.map((m) => ({ id: m, model: make(m) as never })), undefined, { streamStartMs, generateMs });
}

/** MR1 free mode: an id that is the head of a slot's chain becomes that whole chain; any other allowlisted id, or a paid override-only id (#164), is a single model. */
function resolveFree(id: string, env: Env, makeRouter: RouterFactory): MastraModelConfig {
  assertFreeId(id);
  const slot = (Object.keys(FREE_CHAINS) as FreeSlot[]).find((s) => freeChain(s, env)[0] === id && freeChain(s, env).length > 1);
  return buildChain(slot ? freeChain(slot, env) : [id], env, makeRouter);
}

/**
 * Founder chat step 6: builds a named slot's own chain, so a head shared with another slot (router and cheap both start with gpt-oss-20b) never
 * resolves to the other slot's chain, as resolveFree would. Free mode only; in bedrock mode resolve the Bedrock id with resolveModel. Nothing is called here.
 * `opts.generateMs` overrides the per-link generate timeout (default GENERATE_MS, 20 s, or FALLBACK_GENERATE_TIMEOUT_MS in `env`).
 */
export function resolveSlot(slot: FreeSlot, env: Env = process.env, makeRouter: RouterFactory = routerModel, opts: ChainOptions = {}): MastraModelConfig {
  if (!isFreeMode(env)) throw new Error(`resolveSlot("${slot}") runs in free mode only (MODEL_PROVIDER_MODE=free); use resolveModel for a Bedrock id`);
  const chain = freeChain(slot, env);
  if (chain.length === 0) throw new Error(`No free provider key is set for the ${slot} slot`);
  for (const id of chain) assertFreeId(id);
  return buildChain(chain, env, makeRouter, opts);
}

export function resolveModel(id: MastraModelConfig, env: Env = process.env, factory: Factory = createAmazonBedrock, makeRouter: RouterFactory = routerModel): MastraModelConfig {
  // A model object a test or caller already built is returned as it is; any other provider string is refused.
  if (typeof id !== "string") return id;
  if (isFreeMode(env) && !isBedrockModel(id)) return resolveFree(id, env, makeRouter);
  if (!isBedrockModel(id)) throw new Error(`Models run on Amazon Bedrock only: "${id}" is not a bedrock/<model id>`);
  const modelId = id.slice(BEDROCK_PREFIX.length).trim();
  if (!modelId) throw new Error('A Bedrock model needs a model id after "bedrock/"');
  const bedrock = factory({ region: env.AWS_REGION?.trim() || "us-east-1", ...(env.AWS_BEARER_TOKEN_BEDROCK?.trim() ? {} : { credentialProvider: fromNodeProviderChain() }) });
  return bedrock.languageModel(modelId) as unknown as MastraModelConfig;
}
