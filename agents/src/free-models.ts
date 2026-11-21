import { z } from "zod";

/**
 * MR1 (2026-11-18): free-tier fallback while Amazon Bedrock is blocked (AWS Error 002). Founder order, Telegram msg 191.
 * This temporarily relaxes the 2026-11-11 Bedrock-only rule, and only when MODEL_PROVIDER_MODE=free. The default is `bedrock`, unchanged.
 * Everything here is data: swap ids in FREE_CHAINS and FREE_ALLOWLIST, nothing else.
 *
 * All five providers stay recognised (key env, allowlist) but only groq, openrouter and google are in default chains. They are native router prefixes in @mastra/core provider-registry.json (checked 2026-11-18): openrouter, groq, google,
 * huggingface, ollama-cloud. Plain `ollama` (a local server) is not in the registry and is not used.
 * Every id below exists in that registry. TODO(verify #152): that an id is on the provider's FREE plan is NOT confirmed by the registry; #152 confirmed
 * only 4 Gemini ids, and any id a human check rejects is removed here. OpenRouter ids are only accepted when they end in `:free`.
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
 * Ordered fallback chain per slot, set from research issue #136 (2026-11-18). Free-plan status per id: "verified" = #136 confirmed it on the
 * provider's pricing or models page; "unverified" = it is in the Mastra registry but #136 could not confirm a free plan or free limits.
 * Rules the chains obey (tests enforce them):
 * - Only Groq, OpenRouter `:free` and Gemini. Hugging Face (no free credits) and Ollama Cloud (free plan unconfirmed) are not in any default chain;
 *   they stay recognised so an explicit MODEL_* override can still name them.
 * - Gemini's free plan trains on prompts and human reviewers may read them, so `google/` is never a first choice and only ever the last link.
 * - One family per role so judge, Verifier, strong and eval judge stay independent whichever chain member answers. familyOf counts Gemma and
 *   Gemini as separate families although both are Google, so the Verifier (Gemma) and strong (Gemini last link) are only nominally independent.
 * - No model the registry marks deprecated (groq llama-3.1-8b-instant, llama-3.3-70b-versatile, qwen3.6-27b).
 */
export const FREE_CHAINS: Record<FreeSlot, string[]> = {
  // groq/openai/gpt-oss-20b: verified free (#136; Developer-plan limits shown, free numbers in the console only). lfm-3-1.7b:free: registry id with :free suffix, limits unverified.
  cheap: ["groq/openai/gpt-oss-20b", "openrouter/liquid/lfm-3-1.7b:free"],
  // groq/qwen/qwen3.8-27b: verified (#136), but a preview model Groq may drop at short notice. Single link: qwen3.6-27b is deprecated.
  mid: ["groq/qwen/qwen3.8-27b"],
  // openrouter/thinkingmachines/inkling-2-small:free: registry id with :free suffix, quality and tool support unverified.
  // google/gemini-3.8-flash: verified free (#136) but last link only (it trains on prompts); public extracted evidence only, never founder idea text.
  strong: ["openrouter/thinkingmachines/inkling-2-small:free", "google/gemini-3.8-flash"],
  // Injection detector, runs on every page. nemotron-3.5-lightning:free and nemotron-3-ultra-550b-a55b:free: verified (#136). OpenRouter caps free models
  // at 50 requests a day, so this will hit its cap first. TODO(verify #152): a high-limit Groq pick outside the openai-oss and qwen families (none in the registry); #152 found no Groq free-plan numbers (console only).
  judge: ["openrouter/nvidia/nemotron-3.5-lightning:free", "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free"],
  // gemma-4-31b-it:free and gemma-4-26b-a4b-it:free: verified (#136). No gemini fallback: it would share a family with strong's last link.
  verifier: ["openrouter/google/gemma-4-31b-it:free", "openrouter/google/gemma-4-26b-a4b-it:free"],
  // Offline, low volume. #136's gemma pick would collide with the Verifier.
  // TODO(verify #152): xing4.0-29b-a4b:free gave 404 on its OpenRouter page; flint-v1.0 has "no public standard endpoint". Kept only so the chain is not empty
  // (assertFreeOnly throws on an empty chain). Remove each once a replacement is confirmed.
  evalJudge: ["openrouter/xingchen-agi/xing4.0-29b-a4b:free", "openrouter/recursive/flint-v1.0:free"],
  // Not part of the independence rules.
  // TODO(verify #152): nemotron-3-nano-omni-30b-a3b-reasoning has "no public standard endpoint" on OpenRouter. Kept only so the chain is not empty;
  // remove it once a replacement is confirmed.
  visJudge: ["openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free"],
};

/**
 * Free-mode MODEL_* overrides must be one of these (or an OpenRouter `:free` id). Status per id: groq gpt-oss-120b, gpt-oss-20b, qwen3.8-27b verified (#136);
 * gpt-oss-safeguard-20b verified but 3 RPM; google gemini-3.8-flash, 3.6-flash, 3.5-flash-lite, 2.5-flash-lite verified free (#152; 2.5-pro and 2.5-flash are deprecated and removed), gemma-4-31b-it
 * unverified; huggingface ids are override-only (no free inference credits shown), registry ids, free status unverified. ollama-cloud is empty:
 * #152 found no free plan (pay as you go, billed per token), so no id is allowed.
 * TODO(verify #152): confirm every unverified id (Groq free limits, gemma-4-31b-it, Hugging Face) on the provider's own free plan.
 */
export const FREE_ALLOWLIST: Record<string, string[]> = {
  groq: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "openai/gpt-oss-safeguard-20b", "qwen/qwen3.8-27b"],
  google: ["gemini-3.8-flash", "gemini-3.6-flash", "gemini-3.5-flash-lite", "gemini-2.5-flash-lite", "gemma-4-31b-it"],
  huggingface: ["meta-llama/Llama-3.1-8B-Instruct", "Qwen/Qwen3.6-27B", "Qwen/Qwen3.5-27B", "deepseek-ai/DeepSeek-V3.2", "google/gemma-4-31B-it"],
  "ollama-cloud": [], // #152: no free plan, every cloud model is billed per token, so nothing is allowed in free mode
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

/** Providers whose free plan trains on prompts (MR1b). Their key alone must never silently carry a default chain. */
export const TRAINING_PROVIDERS = ["google"];
export const ALLOW_TRAINING_ENV = "FREE_MODE_ALLOW_TRAINING_PROVIDERS";

/**
 * MR1b: a default chain (no MODEL_* override) whose usable members all train on prompts fails at boot unless FREE_MODE_ALLOW_TRAINING_PROVIDERS=true.
 * The message names providers and key variable names only, never values.
 */
function assertNoSilentTraining(env: Env): void {
  if (env[ALLOW_TRAINING_ENV]?.trim() === "true") return;
  for (const slot of Object.keys(FREE_CHAINS) as FreeSlot[]) {
    if (env[SLOT_SETTING[slot]]?.trim()) continue; // an explicit override is the founder's choice
    const chain = freeChain(slot, env);
    if (chain.length === 0 || !chain.every((id) => TRAINING_PROVIDERS.includes(providerOfFree(id)))) continue;
    const missing = [...new Set(FREE_CHAINS[slot].filter((id) => !TRAINING_PROVIDERS.includes(providerOfFree(id))).flatMap((id) => FREE_KEY_ENV[providerOfFree(id)]))];
    throw new Error(`Free mode: the ${slot} chain would run only on ${[...new Set(chain.map(providerOfFree))].join(", ")}, whose free plan trains on prompts. Set one of ${missing.join(", ")}, or set ${ALLOW_TRAINING_ENV}=true to accept it`);
  }
}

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
  assertNoSilentTraining(env);
}
