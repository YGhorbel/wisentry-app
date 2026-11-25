import { z } from "zod";
import { ZDR_ROUTED, zdrRoutingFor, type ZdrRouting } from "./zdr-routing";

/**
 * MR1 (2026-11-18): free-tier fallback while Amazon Bedrock is blocked (AWS Error 002). Founder order, Telegram msg 191.
 * This temporarily relaxes the 2026-11-11 Bedrock-only rule, and only when MODEL_PROVIDER_MODE=free. The default is `bedrock`, unchanged.
 * Everything here is data: swap ids in FREE_CHAINS, FREE_ALLOWLIST, PAID_OVERRIDE_ONLY, DEAD_FREE_IDS and TRAINING_PROVIDERS, nothing else.
 *
 * All five providers stay recognised (key env) but only groq, openrouter and google are free (#164: Ollama Cloud and Hugging Face have no free plan). They are native router prefixes in @mastra/core provider-registry.json (checked 2026-11-18): openrouter, groq, google,
 * huggingface, ollama-cloud. Plain `ollama` (a local server) is not in the registry and is not used.
 * Every id below exists in that registry. TODO(verify #152): that an id is on the provider's FREE plan is NOT confirmed by the registry; #152 confirmed
 * only 4 Gemini ids, and any id a human check rejects is removed here. OpenRouter ids are only accepted when they end in `:free`.
 */
export type FreeSlot = "cheap" | "mid" | "strong" | "judge" | "verifier" | "evalJudge" | "visJudge" | "router";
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
 * Rate limits (research #164, read 2026-11-18). Comment only: there is no limiter for them here.
 * - Groq: 30 RPM, 1,000 RPD, 8K TPM, 200K TPD per model, per org (Developer-plan figures; the Free-plan numbers are console only, not confirmed).
 *   8K TPM caps the input of a single call. A 429 carries retry-after. gpt-oss-120b is shared by mid (fallback) and any override that names it.
 * - OpenRouter `:free`: 20 RPM and 50 RPD for the whole account, shared by every `:free` model (1,000 RPD once $10 of credits has ever been bought,
 *   which is spend and needs the founder). judge, verifier, evalJudge, visJudge and strong's first link all draw on the same 50.
 */

/**
 * Ordered fallback chain per slot, set from research issue #136 (2026-11-18) and updated from #164 (2026-11-18). Free-plan status per id: "verified" = #136 confirmed it on the
 * provider's pricing or models page; "unverified" = it is in the Mastra registry but #136 could not confirm a free plan or free limits.
 * Rules the chains obey (tests enforce them):
 * - Only Groq, OpenRouter `:free` and Gemini. Hugging Face and Ollama Cloud have no free plan (#164), so they are in no chain and no free allowlist;
 *   Hugging Face ids stay in PAID_OVERRIDE_ONLY so an explicit MODEL_* override can still name them, priced as paid.
 * - Gemini's free plan trains on prompts and human reviewers may read them, so `google/` is never a first choice, only ever the last links,
 *   and is dropped from every default chain unless DEPLOY_ENV=development (2026-11-19; a `google/` MODEL_* override is refused there too).
 * - One family per role so judge, Verifier, strong and eval judge stay independent whichever chain member answers. familyOf counts Gemma and
 *   Gemini as separate families although both are Google, so the Verifier (Gemma) and strong (Gemini last link) are only nominally independent.
 * - No model the registry marks deprecated (groq llama-3.1-8b-instant, llama-3.3-70b-versatile, qwen3.6-27b).
 */
export const FREE_CHAINS: Record<FreeSlot, string[]> = {
  // groq/openai/gpt-oss-20b: verified free (#136; Developer-plan limits shown, free numbers in the console only). lfm-3-1.7b:free: registry id with :free suffix, limits unverified.
  // 2026-11-19: cheap carries the onboarding Guide, so gpt-oss-120b and qwen3.8-27b (both live on Groq that day, each with its own per-model limit) come before the tiny lfm.
  cheap: ["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "groq/qwen/qwen3.8-27b", "openrouter/liquid/lfm-3-1.7b:free"],
  // groq/qwen/qwen3.8-27b: verified (#136), but a Preview model ("not for production", #164). gpt-oss-120b (Production, no training) is the fallback (#164).
  mid: ["groq/qwen/qwen3.8-27b", "groq/openai/gpt-oss-120b"],
  // 2026-11-19 (founder bug): inkling-2-small:free went paid-only (404) and gemini-3.8-flash returned 503 or hung, so the whole chain was dead.
  // Strong is the read-through: it must not share a family with cheap, mid, insight or the Verifier, which rules out every live Groq model (gpt-oss, qwen)
  // and Gemma. ling-3.2-flash (inclusionAI), ernie-5.5-flash-preview (Baidu) and dots-3-note-preview (dots.studio) were live OpenRouter :free endpoints
  // that day with tools and structured outputs; their data policy is unpublished, so TRAINING_PROVIDERS flags them. All three share OpenRouter's 50 RPD.
  // ling is pinned to Ant Digital's ZDR endpoint (src/zdr-routing.ts) and, in development only, is not counted as training (NO_TRAINING_IF_ZDR, #237).
  // Gemini 3.5 Flash (on Google's live models list that day) is the last link, development only; public extracted evidence only, never founder idea text.
  strong: ["openrouter/inclusionai/ling-3.2-flash:free", "openrouter/baidu/ernie-5.5-flash-preview:free", "openrouter/dots-studio/dots-3-note-preview:free", "google/gemini-3.5-flash"],
  // Injection detector, runs on every page. nemotron-3.5-lightning:free and nemotron-3-ultra-550b-a55b:free: verified (#136). OpenRouter caps free models
  // at 50 requests a day, so this will hit its cap first. TODO(verify #152): a high-limit Groq pick outside the openai-oss and qwen families (none in the registry); #152 found no Groq free-plan numbers (console only).
  judge: ["openrouter/nvidia/nemotron-3.5-lightning:free", "openrouter/nvidia/nemotron-3-ultra-550b-a55b:free"],
  // gemma-4-31b-it:free and gemma-4-26b-a4b-it:free: verified (#136). No gemini fallback: it would share a family with strong's last link.
  verifier: ["openrouter/google/gemma-4-31b-it:free", "openrouter/google/gemma-4-26b-a4b-it:free"],
  // Offline, low volume. #136's gemma pick would collide with the Verifier. flint-v1.0:free and north-mini-code:free: live endpoints (#164).
  // north-mini-code is a code model; its judging quality is untested (#164 assumption). xing4.0-29b-a4b:free is dead (DEAD_FREE_IDS).
  evalJudge: ["openrouter/recursive/flint-v1.0:free", "openrouter/cohere/north-mini-code:free"],
  // Not part of the independence rules. Both live (#164); NVIDIA trial terms apply (no production use, may train).
  visJudge: ["openrouter/nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free", "openrouter/nvidia/nemotron-3.5-super-vl:free"],
  // Founder chat step 6: the ask router picks one widget id from a fixed enum. Its own chain, so it never inherits cheap's qwen3.8-27b (#262 moves Qwen
  // to the Verifier side) and holds no Gemma (the Verifier family). Built with resolveSlot("router"), never resolveFree: the head is shared with cheap,
  // and resolveFree finds cheap first, so router stays the last key here. Step 10 (#262) owns the final pick.
  router: ["groq/openai/gpt-oss-20b", "groq/openai/gpt-oss-120b", "openrouter/liquid/lfm-3-1.7b:free"],
};

/**
 * Free models a MODEL_* override may name in free mode (or any live OpenRouter `:free` id). Status per id: groq gpt-oss-120b, gpt-oss-20b, qwen3.8-27b verified (#136);
 * gpt-oss-safeguard-20b verified but 3 RPM; google gemini-3.8-flash, 3.6-flash, 3.5-flash-lite, 2.5-flash-lite verified free (#152), gemma-4-31b-it
 * free (#164: Gemma 4 has a free tier only). 2026-11-19: gemini-3.7-flash, 3.5-flash and 3.1-flash-lite added from Google's live models list;
 * 2.5-flash was added too but the live models:check found it dead (DEAD_FREE_IDS), as #152 said; 2.5-pro stays out. Free-plan status of the three added ids is
 * not re-verified on the pricing page. Hugging Face and Ollama Cloud are not here: neither has a free plan (#164; Hugging Face re-checked 2026-11-19, every router provider is priced).
 */
export const FREE_ALLOWLIST: Record<string, string[]> = {
  groq: ["openai/gpt-oss-120b", "openai/gpt-oss-20b", "openai/gpt-oss-safeguard-20b", "qwen/qwen3.8-27b"],
  google: ["gemini-3.8-flash", "gemini-3.7-flash", "gemini-3.6-flash", "gemini-3.5-flash", "gemini-3.5-flash-lite", "gemini-3.1-flash-lite", "gemini-2.5-flash-lite", "gemma-4-31b-it"],
  openrouter: [], // any live `:free` id is accepted (see isAllowedFreeModel); chain members are listed in FREE_CHAINS
};

/**
 * PAID, override only (#164: Hugging Face gives free users no inference credits). Free mode never puts these in a chain; an explicit MODEL_* override may
 * still name one, and it is priced as paid (not 0), so the spend caps count it. Ollama Cloud has none: no free plan, and MR1-V removed its override.
 */
export const PAID_OVERRIDE_ONLY: Record<string, string[]> = {
  huggingface: ["meta-llama/Llama-3.1-8B-Instruct", "Qwen/Qwen3.6-27B", "Qwen/Qwen3.5-27B", "deepseek-ai/DeepSeek-V3.2", "google/gemma-4-31B-it"],
};

/** Ids #164 found no longer served (Ollama tags, OpenRouter endpoints API), plus inkling-2-small:free (paid only, 404) and gemini-2.5-flash (dead in the live models:check), both 2026-11-19. Refused even where an OpenRouter `:free` suffix would otherwise pass. */
export const DEAD_FREE_IDS = [
  "ollama-cloud/nemotron-3-nano:30b",
  "ollama-cloud/mistral-large-3:675b",
  "openrouter/xingchen-agi/xing4.0-29b-a4b:free",
  "openrouter/liquid/lfm-2.5-2.6b:free",
  "openrouter/thinkingmachines/inkling-2-small:free",
  "google/gemini-2.5-flash",
];

const splitId = (id: string): { provider: string; model: string } => {
  const provider = providerOfFree(id);
  return { provider, model: id.slice(provider.length + 1) };
};

export function isAllowedFreeModel(id: string): boolean {
  const { provider, model } = splitId(id);
  if (!(provider in FREE_KEY_ENV) || !model || DEAD_FREE_IDS.includes(id)) return false;
  if (provider === "openrouter") return model.endsWith(":free");
  return (FREE_ALLOWLIST[provider] ?? []).includes(model) || Object.values(FREE_CHAINS).some((c) => c.includes(id));
}

/** A paid id that an explicit free-mode override may still name (PAID_OVERRIDE_ONLY). Never a free model. */
export function isPaidOverrideModel(id: string): boolean {
  const { provider, model } = splitId(id);
  return !!model && !DEAD_FREE_IDS.includes(id) && (PAID_OVERRIDE_ONLY[provider] ?? []).includes(model);
}

const SLOT_SETTING: Record<FreeSlot, string> = { cheap: "MODEL_CHEAP", mid: "MODEL_MID", strong: "MODEL_STRONG", judge: "MODEL_JUDGE", verifier: "MODEL_VERIFIER", evalJudge: "MODEL_EVAL_JUDGE", visJudge: "MODEL_VIS_JUDGE", router: "MODEL_ROUTER" };

/** Gemini (`google/`, not Gemma on OpenRouter) runs only in development: its free plan trains on prompts and humans may read them. */
const isGemini = (id: string): boolean => providerOfFree(id) === "google";
const isDevelopment = (env: Env): boolean => env.DEPLOY_ENV?.trim() === "development";
const geminiAllowed = isDevelopment;

/** The usable chain for a slot: an override is a one-entry chain (no fallback); otherwise the defaults whose provider has a key, in order, without Gemini outside development. */
export function freeChain(slot: FreeSlot, env: Env = process.env): string[] {
  const override = env[SLOT_SETTING[slot]]?.trim();
  if (override) return [override];
  return FREE_CHAINS[slot].filter((id) => hasKey(providerOfFree(id), env) && (geminiAllowed(env) || !isGemini(id)));
}

/** The head of the chain: what modelFor() returns and what the independence checks look at. With no key at all it is the first default (boot fails separately). */
export const freePrimary = (slot: FreeSlot, env: Env = process.env): string => freeChain(slot, env)[0] ?? FREE_CHAINS[slot][0];

/**
 * Model vendors whose free terms allow training on prompts (MR1b, widened by #164). Matched on the whole vendor segment (vendorOf), so
 * openrouter/nvidia/... and openrouter/google/gemma... count as well as google/gemini... . Google: the free tier trains and humans may read (Gemma :free on
 * OpenRouter is served by Google AI Studio; training there is not confirmed, flagged to be safe). NVIDIA: trial terms, no production use, may improve
 * its models. Thinking Machines: a perpetual licence to train on prompts. inclusionAI, Baidu and dots.studio (2026-11-19, strong chain): OpenRouter publishes
 * no data policy for their :free endpoints, so they are flagged until their terms are read (#237 read them: Baidu trains, dots.studio is unclear; ling is
 * exempt per model through NO_TRAINING_IF_ZDR). Their key alone must never silently carry a default chain.
 */
export const TRAINING_PROVIDERS = ["google", "nvidia", "thinkingmachines", "inclusionai", "baidu", "dots-studio"];

/** The vendor segment of a router id: `<router>/<vendor>/<model>` gives the vendor; `<router>/<model>` (google/gemini-...) gives the router itself. */
export const vendorOf = (id: string): string => {
  const parts = id.split("/");
  return (parts.length >= 3 ? parts[1] : parts[0]).toLowerCase();
};
/**
 * Ids whose training flag is off although their vendor is flagged: founder approval per id, development only, and only while the id has a valid
 * ZDR routing in src/zdr-routing.ts (no routing, no exemption). ling (2026-11-19, #237): its only endpoint, Ant Digital, is on OpenRouter's ZDR list,
 * and the routing pins every request to it. Baidu, dots.studio and Google stay flagged.
 */
export const NO_TRAINING_IF_ZDR = ["openrouter/inclusionai/ling-3.2-flash:free"];
export const trainsOnPrompts = (id: string, env: Env = process.env, routed: Record<string, ZdrRouting> = ZDR_ROUTED): boolean => {
  if (!TRAINING_PROVIDERS.includes(vendorOf(id))) return false;
  if (!NO_TRAINING_IF_ZDR.includes(id)) return true;
  const routing = zdrRoutingFor(id, routed); // an invalid routing throws here, at boot
  return !(routing && isDevelopment(env));
};
export const ALLOW_TRAINING_ENV = "FREE_MODE_ALLOW_TRAINING_PROVIDERS";

/** The flag as written, without the environment check. Only `true` counts. */
export const trainingFlagOn = (env: Env = process.env): boolean => env[ALLOW_TRAINING_ENV]?.trim() === "true";

/**
 * Free router brief (2026-11-19): providers that train on prompts are allowed only on a developer machine. The flag set to true anywhere but
 * DEPLOY_ENV=development is refused (throws), so it can never carry a staging or production run. Names variables only, never values.
 */
export function trainingProvidersAllowed(env: Env = process.env): boolean {
  if (!trainingFlagOn(env)) return false;
  if (env.DEPLOY_ENV?.trim() !== "development") throw new Error(`${ALLOW_TRAINING_ENV}=true is refused: it is allowed only with DEPLOY_ENV=development. Unset it in this environment.`);
  return true;
}

/** Vendors in `chain` whose free terms allow training on prompts, after the ZDR exemption, in chain order. Empty when none do. */
export function trainingVendors(chain: readonly string[], env: Env = process.env): string[] {
  return [...new Set(chain.filter((id) => trainsOnPrompts(id, env)).map(vendorOf))];
}

/** Settings that pick a writer. Outside development their override must not train on prompts, whatever the opt-in says (step 10, R2). */
export const WRITER_SETTINGS = ["MODEL_MID", "MODEL_INSIGHT"] as const;
export type WriterSetting = (typeof WRITER_SETTINGS)[number];

/**
 * MR1b, widened by step 10 (F11). Free mode boot rules, in this order; messages name settings and vendors only, never values:
 * 1. Outside DEPLOY_ENV=development, a writer override (WRITER_SETTINGS) that trains on prompts fails, even with the opt-in: writers see Brief fields,
 *    which may hold idea text, so a training writer is for synthetic data on a developer machine only (R2).
 * 2. FREE_MODE_ALLOW_TRAINING_PROVIDERS=true (development only, else it throws) accepts the rest.
 * 3. A default chain (no MODEL_* override) with at least one training member fails: every member trains ("would run only on"), or a clean head
 *    would silently fall back to a training member ("falls back to"). An explicit override is the founder's choice and is skipped here.
 * `slots` narrows rule 3 to the chains a caller will actually run (eval:router --live runs the router chain only). It defaults to every slot,
 * which is what server boot checks; rules 1 and 2 always apply in full.
 */
export function assertNoSilentTraining(env: Env = process.env, slots: readonly FreeSlot[] = Object.keys(FREE_CHAINS) as FreeSlot[]): void {
  if (!isDevelopment(env)) {
    for (const name of WRITER_SETTINGS) {
      const v = env[name]?.trim();
      if (!v || !trainsOnPrompts(v, env)) continue;
      throw new Error(`Free mode: ${name} names a ${vendorOf(v)} model, whose free terms allow training on prompts. A writer sees Brief fields, so it may run only with DEPLOY_ENV=development (synthetic data only). Set ${name} to a model that does not train.`);
    }
  }
  if (trainingProvidersAllowed(env)) return;
  for (const slot of slots) {
    if (env[SLOT_SETTING[slot]]?.trim()) continue; // an explicit override is the founder's choice
    const chain = freeChain(slot, env);
    const training = trainingVendors(chain, env);
    if (training.length === 0) continue;
    if (!chain.every((id) => trainsOnPrompts(id, env))) {
      throw new Error(`Free mode: the ${slot} chain falls back to ${training.join(", ")}, whose free terms allow training on prompts. Set ${SLOT_SETTING[slot]} to one model, or ${ALLOW_TRAINING_ENV}=true (development only).`);
    }
    const missing = [...new Set(FREE_CHAINS[slot].filter((id) => !trainsOnPrompts(id, env)).flatMap((id) => FREE_KEY_ENV[providerOfFree(id)]))];
    const fix = [...(missing.length ? [`set one of ${missing.join(", ")}`] : []), `set ${SLOT_SETTING[slot]} to a model you choose`, `set ${ALLOW_TRAINING_ENV}=true to accept it`];
    throw new Error(`Free mode: the ${slot} chain would run only on ${[...new Set(chain.map(vendorOf))].join(", ")}, whose free terms allow training on prompts. Either ${fix.join(", or ")}`);
  }
}

/**
 * Free mode boot check: every MODEL_* names an allowlisted free model (or a PAID_OVERRIDE_ONLY id), and every slot has at least one provider with a key.
 * `trainingSlots` is passed to assertNoSilentTraining (default: every slot); the allowlist and key checks always cover every setting and slot.
 */
export function assertFreeOnly(env: Env = process.env, trainingSlots?: readonly FreeSlot[]): void {
  for (const name of [...Object.values(SLOT_SETTING), "MODEL_INSIGHT"]) {
    const v = env[name]?.trim();
    if (!v) continue;
    if (v.startsWith("openrouter/") && !v.endsWith(":free")) throw new Error(`${name} must be an OpenRouter :free id in free mode (got "${v}")`);
    if (!isAllowedFreeModel(v) && !isPaidOverrideModel(v)) throw new Error(`${name} is not in the free-model allowlist (src/free-models.ts): "${v}"`);
    if (isGemini(v) && !geminiAllowed(env)) throw new Error(`${name} names a Gemini model ("${v}"), which free mode allows only when DEPLOY_ENV=development`);
  }
  for (const slot of Object.keys(FREE_CHAINS) as FreeSlot[]) {
    if (freeChain(slot, env).length === 0) throw new Error(`MODEL_PROVIDER_MODE=free but no free provider key is set for ${slot} (one of: ${[...new Set(FREE_CHAINS[slot].map((m) => FREE_KEY_ENV[providerOfFree(m)].join(" or ")))].join(", ")})`);
  }
  assertNoSilentTraining(env, trainingSlots);
}
