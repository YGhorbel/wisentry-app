import { createAmazonBedrock } from "@ai-sdk/amazon-bedrock";
import type { MastraModelConfig } from "@mastra/core/llm";
import { fromNodeProviderChain } from "@aws-sdk/credential-providers";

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

export function resolveModel(id: MastraModelConfig, env: Env = process.env, factory: Factory = createAmazonBedrock): MastraModelConfig {
  // A model object a test or caller already built is returned as it is; any other provider string is refused.
  if (typeof id !== "string") return id;
  if (!isBedrockModel(id)) throw new Error(`Models run on Amazon Bedrock only: "${id}" is not a bedrock/<model id>`);
  const modelId = id.slice(BEDROCK_PREFIX.length).trim();
  if (!modelId) throw new Error('A Bedrock model needs a model id after "bedrock/"');
  const bedrock = factory({ region: env.AWS_REGION?.trim() || "us-east-1", ...(env.AWS_BEARER_TOKEN_BEDROCK?.trim() ? {} : { credentialProvider: fromNodeProviderChain() }) });
  return bedrock.languageModel(modelId) as unknown as MastraModelConfig;
}
