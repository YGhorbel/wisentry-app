import { ModelRouterLanguageModel } from "@mastra/core/llm";
import { classifyError } from "./fallback-model";
import { FREE_CHAINS, freeChain, type FreeSlot } from "./free-models";
import { withZdrRouting } from "./zdr-routing";

/**
 * Free-model liveness check (2026-11-19, after the strong chain died without notice). `npm run models:check` calls each chain's first model once
 * (`--all`: every member) with a fixed one-line prompt and logs which ids answered. Logs carry the id, a status and the time, never an error message,
 * a prompt or a key. Each call draws on the provider's free quota (OpenRouter: 50 requests a day for the whole account), so it is never run in a test.
 */
type Env = Record<string, string | undefined>;
export type CheckStatus = "alive" | "dead" | "unavailable" | "rate_limited" | "too_large" | "error";
export type CheckResult = { id: string; status: CheckStatus; ms: number };
export type CheckEvent = { msg: "models.check"; id: string; status: CheckStatus; ms: number };
/** Resolves when the model answered; throws the provider error otherwise. */
export type Probe = (id: string, signal: AbortSignal) => Promise<void>;

export const CHECK_TIMEOUT_MS = 30_000;
const defaultLog = (e: CheckEvent): void => { console.info(JSON.stringify(e)); };

const statusOf = (e: unknown): CheckStatus => {
  const c = classifyError(e);
  if (c === "unavailable") return "dead";
  if (c === "server_error" || c === "timeout") return "unavailable";
  if (c === "rate_limit") return "rate_limited";
  if (c === "too_large") return "too_large";
  return "error";
};

/** One call per id, in order (gentle on shared free quotas). A call past `timeoutMs` is aborted and counts as unavailable. */
export async function checkModels(o: { ids: string[]; probe: Probe; log?: (e: CheckEvent) => void; timeoutMs?: number; now?: () => number }): Promise<CheckResult[]> {
  const log = o.log ?? defaultLog, now = o.now ?? Date.now, timeoutMs = o.timeoutMs ?? CHECK_TIMEOUT_MS;
  const out: CheckResult[] = [];
  for (const id of o.ids) {
    const start = now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(Object.assign(new Error("check timed out"), { name: "TimeoutError" })), timeoutMs);
    let status: CheckStatus;
    try {
      await o.probe(id, ctrl.signal);
      status = "alive";
    } catch (e) {
      status = ctrl.signal.aborted ? "unavailable" : statusOf(e);
    } finally {
      clearTimeout(timer);
    }
    const r = { id, status, ms: now() - start };
    log({ msg: "models.check", ...r });
    out.push(r);
  }
  return out;
}

/** The ids each slot would use now (keys present, Gemini only in development, overrides applied). */
export const freeChainsSummary = (env: Env = process.env): Record<FreeSlot, string[]> =>
  Object.fromEntries((Object.keys(FREE_CHAINS) as FreeSlot[]).map((s) => [s, freeChain(s, env)])) as Record<FreeSlot, string[]>;

/** Each chain's first model, or every member with `all`, without repeats. */
export function idsToCheck(env: Env = process.env, opts: { all?: boolean } = {}): string[] {
  const chains = Object.values(freeChainsSummary(env));
  return [...new Set(chains.flatMap((c) => (opts.all ? c : c.slice(0, 1))))];
}

/** Boot log: which ids each chain will try, in order. No call is made. */
export function logFreeChains(env: Env = process.env, log: (e: { msg: "free chains"; chains: Record<FreeSlot, string[]> }) => void = (e) => console.info(JSON.stringify(e))): void {
  log({ msg: "free chains", chains: freeChainsSummary(env) });
}

type GenerateResult = { content?: unknown[]; stream?: ReadableStream<{ type?: string; error?: unknown }> };

type ProbeModel = { doGenerate: (o: never) => Promise<unknown> };
/**
 * A probe: one doGenerate with a fixed prompt. A missing key comes back as an error part, which is thrown. A ZDR-routed id (ling) is checked
 * through its routing, so "alive" means its zero-retention endpoint answered.
 */
export const makeRouterProbe = (make: (id: string) => ProbeModel = (id) => new ModelRouterLanguageModel(id) as unknown as ProbeModel): Probe => async (id, signal) => {
  const model = withZdrRouting(id, make(id));
  const r = (await model.doGenerate({
    prompt: [{ role: "user", content: [{ type: "text", text: "Reply with OK." }] }],
    maxOutputTokens: 64,
    abortSignal: signal,
  } as never)) as unknown as GenerateResult;
  if (Array.isArray(r.content) || !r.stream) return;
  const reader = r.stream.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    if (value?.type === "error") throw value.error;
  }
};

/** The real probe, through the Mastra router. */
export const routerProbe: Probe = makeRouterProbe();

/** Opt-in boot check (MODELS_CHECK_ON_BOOT=1): checks the chain heads in the background; a failure is logged, never thrown. */
export function maybeCheckOnBoot(env: Env = process.env): void {
  if (env.MODELS_CHECK_ON_BOOT?.trim() !== "1") return;
  void checkModels({ ids: idsToCheck(env), probe: routerProbe }).catch(() => console.warn(JSON.stringify({ msg: "models.check failed" })));
}
