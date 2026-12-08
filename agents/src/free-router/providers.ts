import { z } from "zod";
import { DEAD_FREE_IDS, FREE_ALLOWLIST, trainsOnPrompts } from "../free-models";

/**
 * Free router providers (brief 2026-11-19, internal tests only). Data only: edit this file to change order, models or caps.
 * - Order: Groq, Mistral (free Experiment plan), OpenRouter `:free`, then Gemini (Google AI Studio free tier, DEPLOY_ENV=development only),
 *   then NVIDIA NIM (build.nvidia.com trial). NVIDIA is last and only takes calls flagged publicText (public or synthetic text).
 * - Every provider is a free tier. No paid provider is listed, so a rate limit can only ever move to another free tier.
 * - Every provider stays internal_test_only. Nothing here is cleared for customer data (#170, pre-launch provider terms).
 * - Router ids are Mastra model router strings, checked in @mastra/core provider-registry.json (2026-11-19): groq, mistral, openrouter, google, nvidia.
 *   The keys are read by the Mastra router itself from process.env under these names.
 * Mistral and NVIDIA are not in free-models.ts FREE_KEY_ENV on purpose: a MODEL_* override must not reach them and skip the publicText rule.
 */
export type FreeProviderId = "groq" | "mistral" | "openrouter" | "google" | "nvidia";
type Env = Record<string, string | undefined>;

export type FreeProvider = {
  id: FreeProviderId;
  keyEnv: string[];
  model: string;
  /** Requests a day before the router skips it. Undefined = counted, not capped. */
  dailyCap?: number;
  /** Joins only when DEPLOY_ENV=development. */
  devOnly?: boolean;
  /** Takes only calls flagged publicText (public or synthetic text, never founder input). */
  publicTextOnly?: boolean;
  /** Whether the free terms let the provider train on prompts, for this model and env. Needs the training opt-in when true. */
  trains: (model: string, env: Env) => boolean;
  terms: "internal_test_only";
};

/**
 * Caps per UTC day. OpenRouter `:free`: 50 requests a day for the whole account (#164). Groq: 1,000 RPD per model is the Developer-plan figure,
 * TODO(verify): the Free-plan numbers are console only. Mistral, Gemini and NVIDIA: no confirmed daily figure, so counted but uncapped;
 * a 429 or a quota error still moves on, and a quota error stops the provider for the rest of the day.
 */
export const FREE_PROVIDERS: readonly FreeProvider[] = [
  { id: "groq", keyEnv: ["GROQ_API_KEY"], model: "groq/openai/gpt-oss-120b", dailyCap: 1000, trains: () => false, terms: "internal_test_only" },
  // Mistral's free Experiment plan may use prompts for training unless the workspace turns it off; MISTRAL_TRAINING_OFF=true records that it is off.
  { id: "mistral", keyEnv: ["MISTRAL_API_KEY"], model: "mistral/mistral-small-latest", trains: (_m, env) => env.MISTRAL_TRAINING_OFF?.trim() !== "true", terms: "internal_test_only" },
  // flint-v1.0:free: a live endpoint (#164), vendor not in TRAINING_PROVIDERS. A training vendor named by an override is caught by trainsOnPrompts.
  { id: "openrouter", keyEnv: ["OPENROUTER_API_KEY"], model: "openrouter/recursive/flint-v1.0:free", dailyCap: 50, trains: (m) => trainsOnPrompts(m), terms: "internal_test_only" },
  // The Gemini free tier trains on prompts and humans may read them (#136), so it also needs the training opt-in, which is itself development only.
  { id: "google", keyEnv: ["GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"], model: "google/gemini-3.8-flash", devOnly: true, trains: () => true, terms: "internal_test_only" },
  // NVIDIA trial terms: no production use, may improve its models. Gated by publicText instead of the training opt-in: public text has nothing to leak.
  { id: "nvidia", keyEnv: ["NVIDIA_API_KEY"], model: "nvidia/nvidia/nemotron-3-ultra-550b-a55b", publicTextOnly: true, trains: () => true, terms: "internal_test_only" },
];

export const hasProviderKey = (p: FreeProvider, env: Env): boolean => p.keyEnv.some((k) => !!env[k]?.trim());

/** FREE_DAILY_CAP_<PROVIDER> overrides a cap (a whole number, 0 disables the provider). A bad value fails loudly instead of uncapping. */
export const capEnvName = (id: FreeProviderId): string => `FREE_DAILY_CAP_${id.toUpperCase()}`;
const Cap = z.coerce.number().int().nonnegative();

export function dailyCapOf(p: FreeProvider, env: Env): number | undefined {
  const raw = env[capEnvName(p.id)]?.trim();
  if (!raw) return p.dailyCap;
  const parsed = Cap.safeParse(raw);
  if (!parsed.success) throw new Error(`${capEnvName(p.id)} must be a whole number of requests a day, 0 or more`);
  return parsed.data;
}

/**
 * A model a caller may name for a provider instead of its default. The id must keep the provider's prefix; OpenRouter ids must be `:free`;
 * dead ids are refused; Groq and Gemini ids must be on the free allowlist in free-models.ts. Mistral and NVIDIA serve their free tiers on any model.
 */
export function isAllowedRouterModel(p: FreeProvider, id: string): boolean {
  if (!id.startsWith(`${p.id}/`) || DEAD_FREE_IDS.includes(id)) return false;
  const model = id.slice(p.id.length + 1);
  if (!model) return false;
  if (p.id === "openrouter") return model.endsWith(":free");
  if (p.id === "groq" || p.id === "google") return (FREE_ALLOWLIST[p.id] ?? []).includes(model);
  return true;
}
