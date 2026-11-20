import { z } from "zod";

/**
 * MR1 (2026-11-18): free-tier fallback while Amazon Bedrock is blocked (AWS Error 002). Founder order, Telegram msg 191.
 * This temporarily relaxes the 2026-11-11 Bedrock-only rule, and only when MODEL_PROVIDER_MODE=free. The default is `bedrock`, unchanged.
 * Everything here is data: the research job that verifies free-tier limits swaps ids in FREE_CHAINS and FREE_ALLOWLIST, nothing else.
 *
 * All five providers are native router prefixes in @mastra/core provider-registry.json (checked 2026-11-18): openrouter, groq, google,
 * huggingface, ollama-cloud. Plain `ollama` (a local server) is not in the registry and is not used.
 * Every id below exists in that registry. TODO(research): that an id is on the provider's FREE plan is NOT confirmed by the registry; the
 * research job must confirm it, and any id it rejects is removed here. OpenRouter ids are only accepted when they end in `:free`.
 */
export type FreeSlot = "cheap" | "mid" | "strong" | "judge" | "verifier" | "evalJudge" | "visJudge";
type Env = Record<string, string | undefined>;

export const providerMode = (env: Env = process.env): "bedrock" | "free" => z.enum(["bedrock", "free"]).default("bedrock").parse(env.MODEL_PROVIDER_MODE?.trim() || undefined);
export const isFreeMode = (env: Env = process.env): boolean => providerMode(env) === "free";

/** Router prefix -> the env vars that hold its key (first one set wins). The names are the ones the Mastra router reads. */
export const FREE_KEY_ENV: Record<string, string[]> = {
  openrouter: ["OPENROUTER_API_KEY"],
  groq: ["GROQ_API_KEY"],
  google: ["GOOGLE_GENERATIVE_AI_API_KEY", "GOOGLE_API_KEY"],
  huggingface: ["HF_TOKEN"],
  "ollama-cloud": ["OLLAMA_API_KEY"],
};

export const providerOfFree = (id: string): string => id.split("/")[0];
const hasKey = (provider: string, env: Env): boolean => (FREE_KEY_ENV[provider] ?? []).some((k) => !!env[k]?.trim());

/**
 * Ordered fallback chain per slot. One model family per slot so the independence rules (judge vs generators, Verifier, eval judge)
 * hold whichever member answers: cheap Llama, mid Qwen, strong Gemini, detector gpt-oss, Verifier DeepSeek, eval judge Nemotron.
 */
export const FREE_CHAINS: Record<FreeSlot, string[]> = {
  cheap: ["groq/llama-3.1-8b-instant", "huggingface/meta-llama/Llama-3.1-8B-Instruct"],
  mid: ["groq/qwen/qwen3.6-27b", "huggingface/Qwen/Qwen3.6-27B"],
  strong: ["google/gemini-2.5-pro", "google/gemini-2.5-flash"],
  judge: ["groq/openai/gpt-oss-safeguard-20b", "ollama-cloud/gpt-oss:20b"],
  verifier: ["huggingface/deepseek-ai/DeepSeek-V3.2", "ollama-cloud/deepseek-v4.1-flash"],
  evalJudge: ["openrouter/nvidia/nemotron-3-ultra-550b-a55b:free", "ollama-cloud/nemotron-3-super"],
  visJudge: ["ollama-cloud/mistral-large-3:675b"],
};

/** Free-mode MODEL_* overrides must be one of these (or an OpenRouter `:free` id). Extra ids are confirmed in the registry, free plan unconfirmed. */
export const FREE_ALLOWLIST: Record<string, string[]> = {
  groq: ["llama-3.1-8b-instant", "llama-3.3-70b-versatile", "openai/gpt-oss-120b", "openai/gpt-oss-20b", "openai/gpt-oss-safeguard-20b", "qwen/qwen3.6-27b"],
  google: ["gemini-2.5-pro", "gemini-2.5-flash", "gemini-2.5-flash-lite", "gemma-4-31b-it"],
  huggingface: ["meta-llama/Llama-3.1-8B-Instruct", "Qwen/Qwen3.6-27B", "Qwen/Qwen3.5-27B", "deepseek-ai/DeepSeek-V3.2", "google/gemma-4-31B-it"],
  "ollama-cloud": ["gpt-oss:20b", "gpt-oss:120b", "gemma4:31b", "deepseek-v4.1-flash", "nemotron-3-super", "nemotron-3-nano:30b", "mistral-large-3:675b"],
  openrouter: [], // any `:free` id is accepted (see isAllowedFreeModel); chain members are listed in FREE_CHAINS
};

export function isAllowedFreeModel(id: string): boolean {
  const provider = providerOfFree(id);
  if (!(provider in FREE_KEY_ENV)) return false;
  const model = id.slice(provider.length + 1);
  if (!model) return false;
  if (provider === "openrouter") return model.endsWith(":free");
  return FREE_ALLOWLIST[provider].includes(model) || Object.values(FREE_CHAINS).some((c) => c.includes(id));
}

const SLOT_SETTING: Record<FreeSlot, string> = { cheap: "MODEL_CHEAP", mid: "MODEL_MID", strong: "MODEL_STRONG", judge: "MODEL_JUDGE", verifier: "MODEL_VERIFIER", evalJudge: "MODEL_EVAL_JUDGE", visJudge: "MODEL_VIS_JUDGE" };

/** The usable chain for a slot: an override is a one-entry chain (no fallback); otherwise the defaults whose provider has a key, in order. */
export function freeChain(slot: FreeSlot, env: Env = process.env): string[] {
  const override = env[SLOT_SETTING[slot]]?.trim();
  if (override) return [override];
  return FREE_CHAINS[slot].filter((id) => hasKey(providerOfFree(id), env));
}

/** The head of the chain: what modelFor() returns and what the independence checks look at. With no key at all it is the first default (boot fails separately). */
export const freePrimary = (slot: FreeSlot, env: Env = process.env): string => freeChain(slot, env)[0] ?? FREE_CHAINS[slot][0];

/** Free mode boot check: every MODEL_* names an allowlisted free model, and every slot has at least one provider with a key. */
export function assertFreeOnly(env: Env = process.env): void {
  for (const name of [...Object.values(SLOT_SETTING), "MODEL_INSIGHT"]) {
    const v = env[name]?.trim();
    if (!v) continue;
    if (v.startsWith("openrouter/") && !v.endsWith(":free")) throw new Error(`${name} must be an OpenRouter :free id in free mode (got "${v}")`);
    if (!isAllowedFreeModel(v)) throw new Error(`${name} is not in the free-model allowlist (src/free-models.ts): "${v}"`);
  }
  for (const slot of Object.keys(FREE_CHAINS) as FreeSlot[]) {
    if (freeChain(slot, env).length === 0) throw new Error(`MODEL_PROVIDER_MODE=free but no free provider key is set for ${slot} (one of: ${[...new Set(FREE_CHAINS[slot].map((m) => FREE_KEY_ENV[providerOfFree(m)].join(" or ")))].join(", ")})`);
  }
}
