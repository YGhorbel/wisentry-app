import type { MastraModelConfig } from "@mastra/core/llm";
import { ModelRouterLanguageModel } from "@mastra/core/llm";
import { classifyError } from "../fallback-model";
import { trainingProvidersAllowed } from "../free-models";
import { createMemoryUsageCounter, dayOf, type FreeUsageCounter } from "./counter";
import { FREE_PROVIDERS, dailyCapOf, hasProviderKey, isAllowedRouterModel, type FreeProvider, type FreeProviderId } from "./providers";

/**
 * Free router (brief 2026-11-19): one call, tried across the free providers in FREE_PROVIDERS order. Internal tests only.
 * - A 429 cools the provider down (retry-after, else 60 s) and moves on. A quota error moves on and keeps the provider off for the UTC day.
 *   A 5xx or a timeout moves on. Any other error (a 400, a schema error) is thrown at once: another model would hide the bug.
 * - It never falls back to a paid provider: only the free tiers in FREE_PROVIDERS are reachable. When none is left it throws FreeProvidersExhaustedError.
 * - Only the start of a call is covered: an error in the middle of a stream is not retried (as in fallback-model.ts).
 * - Logs and errors carry the provider, the model and the outcome only, never a prompt, an error message or a key.
 * Not wired into the slot chains or mastra/index.ts: callers opt in with createFreeRouter(...).model() or .run().
 */
type Env = Record<string, string | undefined>;
type Call = (options: unknown) => Promise<unknown>;
export type FreeLanguageModel = { doGenerate: Call; doStream: Call };

export type SkipReason =
  | "dev_only" | "public_text_only" | "missing_key" | "trains_on_prompts" | "cooling_down" | "daily_cap"
  | "rate_limited" | "quota_exhausted" | "server_error" | "timeout";
export type Skip = { provider: FreeProviderId; reason: SkipReason };
export type FreeRouterEvent = { provider: FreeProviderId; model: string; outcome: SkipReason };
export type FreeCallOptions = {
  /** The call holds only public or synthetic text (never founder input). Required for NVIDIA. */
  publicText?: boolean;
};

export class FreeProvidersExhaustedError extends Error {
  readonly code = "free_providers_exhausted";
  constructor(readonly skipped: Skip[]) {
    super(`Every free provider is skipped or exhausted: ${skipped.map((s) => `${s.provider} (${s.reason})`).join(", ") || "none configured"}`);
    this.name = "FreeProvidersExhaustedError";
  }
}

const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_COOLDOWN_MS = 3_600_000;

const textOf = (e: unknown): string => {
  const o = e as { message?: unknown; code?: unknown; responseBody?: unknown; data?: unknown } | null;
  let data = "";
  try { data = o?.data === undefined ? "" : JSON.stringify(o.data); } catch { /* unserialisable data: ignore */ }
  return [o?.message, o?.code, o?.responseBody, data].map((v) => (typeof v === "string" ? v : "")).join(" ");
};

/**
 * A quota error: 402, or a rate limit whose text names a daily, monthly or account quota (OpenRouter `free-models-per-day`, Groq `requests per day`,
 * Gemini `...PerDay...`, OpenAI-style `insufficient_quota`). A per-minute limit is only a rate limit, even when the text says "quota".
 */
export function isQuotaError(e: unknown): boolean {
  const cls = classifyError(e);
  const status = (e as { statusCode?: unknown; status?: unknown } | null);
  if (status?.statusCode === 402 || status?.status === 402) return true;
  if (cls !== "rate_limit") return false;
  const text = textOf(e);
  if (/per[ _-]?minute/i.test(text)) return false;
  return /per[ _-]?day|daily|monthly|insufficient_quota|quota/i.test(text);
}

const retryAfterMs = (e: unknown): number => {
  const h = (e as { responseHeaders?: Record<string, unknown> } | null)?.responseHeaders;
  const raw = h?.["retry-after"] ?? h?.["Retry-After"];
  const secs = typeof raw === "string" || typeof raw === "number" ? Number(raw) : NaN;
  if (!Number.isFinite(secs) || secs <= 0) return DEFAULT_COOLDOWN_MS;
  return Math.min(secs * 1000, MAX_COOLDOWN_MS);
};

const failureOf = (e: unknown): SkipReason | undefined => {
  if (isQuotaError(e)) return "quota_exhausted";
  const cls = classifyError(e);
  if (cls === "rate_limit") return "rate_limited";
  if (cls === "server_error") return "server_error";
  if (cls === "timeout") return "timeout";
  return undefined;
};

const sharedCounter = createMemoryUsageCounter();
const routerModel = (id: string): FreeLanguageModel => new ModelRouterLanguageModel(id as never) as unknown as FreeLanguageModel;
const defaultLog = (e: FreeRouterEvent): void => { console.warn(JSON.stringify({ msg: "free router", ...e })); };

export type FreeRouterDeps = {
  env?: Env;
  /** Defaults to one in-memory counter shared by every router in the process. */
  counter?: FreeUsageCounter;
  makeModel?: (id: string) => FreeLanguageModel;
  now?: () => Date;
  log?: (e: FreeRouterEvent) => void;
  /** A model per provider instead of its default; each must stay inside that provider's free tier (isAllowedRouterModel). */
  models?: Partial<Record<FreeProviderId, string>>;
};

type Candidate = { provider: FreeProvider; id: string; cap: number | undefined };

export function createFreeRouter(deps: FreeRouterDeps = {}) {
  const env = deps.env ?? process.env;
  const counter = deps.counter ?? sharedCounter;
  const makeModel = deps.makeModel ?? routerModel;
  const now = deps.now ?? (() => new Date());
  const log = deps.log ?? defaultLog;
  const trainingAllowed = trainingProvidersAllowed(env); // throws when the opt-in is set outside DEPLOY_ENV=development
  const dev = env.DEPLOY_ENV?.trim() === "development";

  const entries = FREE_PROVIDERS.map((provider) => {
    const id = deps.models?.[provider.id]?.trim() || provider.model;
    if (!isAllowedRouterModel(provider, id)) throw new Error(`Free router: "${id}" is not a free-tier model for ${provider.id}`);
    return { provider, id, cap: dailyCapOf(provider, env) };
  });
  const cooldownUntil = new Map<FreeProviderId, number>();
  const built = new Map<string, FreeLanguageModel>();
  const modelOf = (id: string): FreeLanguageModel => {
    let m = built.get(id);
    if (!m) { m = makeModel(id); built.set(id, m); }
    return m;
  };

  /** Checks that do not depend on time or usage: environment, call flag, key, training terms. */
  const staticSkip = (c: Candidate, opts: FreeCallOptions): SkipReason | undefined => {
    const p = c.provider;
    if (p.devOnly && !dev) return "dev_only";
    if (p.publicTextOnly && !opts.publicText) return "public_text_only";
    if (!hasProviderKey(p, env)) return "missing_key";
    if (!p.publicTextOnly && p.trains(c.id, env) && !trainingAllowed) return "trains_on_prompts";
    return undefined;
  };

  async function run<T>(attempt: (model: FreeLanguageModel, id: string) => Promise<T>, opts: FreeCallOptions = {}): Promise<T> {
    const skipped: Skip[] = [];
    for (const c of entries) {
      const pid = c.provider.id;
      const model = c.id.slice(pid.length + 1);
      const fixed = staticSkip(c, opts);
      if (fixed) { skipped.push({ provider: pid, reason: fixed }); continue; }
      const t = now();
      if ((cooldownUntil.get(pid) ?? 0) > t.getTime()) { skipped.push({ provider: pid, reason: "cooling_down" }); continue; }
      const day = dayOf(t);
      if (!(await counter.take(pid, day, c.cap))) { skipped.push({ provider: pid, reason: "daily_cap" }); continue; }
      try {
        return await attempt(modelOf(c.id), c.id);
      } catch (e) {
        const reason = failureOf(e);
        if (!reason) throw e;
        if (reason === "quota_exhausted") await counter.exhaust(pid, day);
        if (reason === "rate_limited") cooldownUntil.set(pid, now().getTime() + retryAfterMs(e));
        log({ provider: pid, model, outcome: reason });
        skipped.push({ provider: pid, reason });
      }
    }
    throw new FreeProvidersExhaustedError(skipped);
  }

  /** The providers a call with these options could reach, before time and usage checks. */
  const eligible = (opts: FreeCallOptions = {}): string[] => entries.filter((c) => !staticSkip(c, opts)).map((c) => c.id);

  /** A language model for an Agent: doGenerate and doStream walk the free providers on every call. */
  function model(opts: FreeCallOptions = {}): MastraModelConfig {
    const ids = eligible(opts);
    return {
      specificationVersion: "v2",
      provider: "free-router",
      modelId: ids.join(">") || "free-router",
      supportedUrls: {},
      defaultObjectGenerationMode: "json",
      supportsStructuredOutputs: true,
      doGenerate: (o: unknown) => run((m) => m.doGenerate(o), opts),
      doStream: (o: unknown) => run((m) => m.doStream(o), opts),
    } as unknown as MastraModelConfig;
  }

  return { run, model, eligible };
}

export type FreeRouter = ReturnType<typeof createFreeRouter>;
