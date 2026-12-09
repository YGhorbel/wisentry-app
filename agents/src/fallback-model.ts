import type { MastraModelConfig } from "@mastra/core/llm";

/**
 * A language model that tries an ordered chain. It moves to the next member only on rate limits (429), server errors (5xx), timeouts,
 * a dead or withdrawn id (404, 410: free models disappear without notice) and a request too large for that model (413);
 * a 400, a validation error or any content error is thrown at once, because another model would not fix it and would hide the bug.
 * A stream that has not started after `streamStartMs` counts as a timeout and the next member is tried; a caller abort is never retried.
 * Only the start of a call is covered: an error in the middle of a stream is not retried.
 * Logs carry the provider, the model and the error class, never a prompt, a message or a key.
 */
type Call = (options: unknown) => Promise<unknown>;
type Member = { id: string; model: { doGenerate: Call; doStream: Call } };
export type FallbackEvent = { provider: string; model: string; errorClass: ErrorClass };
export type ErrorClass = "rate_limit" | "server_error" | "timeout" | "unavailable" | "too_large" | "other";
export type FallbackOptions = { streamStartMs?: number };
/** How long a member may take to start its stream before the next one is tried, unless GUIDE_STREAM_START_TIMEOUT_MS says otherwise. */
export const STREAM_START_MS = 20_000;
export const STREAM_START_ENV = "GUIDE_STREAM_START_TIMEOUT_MS";

/** The stream-start timeout from the environment: unset or blank keeps the default; anything but a positive whole number of ms stops the caller. */
export function streamStartMsFromEnv(env: Record<string, string | undefined> = process.env): number {
  const raw = env[STREAM_START_ENV]?.trim();
  if (!raw) return STREAM_START_MS;
  const n = Number(raw);
  if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0) throw new Error(`${STREAM_START_ENV} must be a positive integer of milliseconds (default ${STREAM_START_MS})`);
  return n;
}

const statusOf = (e: unknown): number | undefined => {
  const o = e as { statusCode?: unknown; status?: unknown; response?: { status?: unknown } } | null;
  const s = o?.statusCode ?? o?.status ?? o?.response?.status;
  return typeof s === "number" ? s : undefined;
};

export function classifyError(e: unknown): ErrorClass {
  const s = statusOf(e);
  if (s === 429) return "rate_limit";
  if (s === 404 || s === 410) return "unavailable";
  if (s === 413) return "too_large";
  if (s !== undefined && s >= 500 && s <= 599) return "server_error";
  const o = e as { name?: unknown; code?: unknown; message?: unknown } | null;
  const code = String(o?.code ?? "");
  if (o?.name === "TimeoutError" || ["ETIMEDOUT", "ECONNRESET", "ECONNABORTED", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT"].includes(code)) return "timeout";
  if (s === undefined && /timed? ?out/i.test(String(o?.message ?? ""))) return "timeout";
  return "other";
}

export const isFallbackError = (e: unknown): boolean => classifyError(e) !== "other";

const defaultLog = (e: FallbackEvent): void => { console.warn(JSON.stringify({ msg: "model fallback", ...e })); };

const startTimeout = (): Error => Object.assign(new Error("model stream did not start in time"), { name: "TimeoutError" });

/** Calls doStream with its own abort signal, linked to the caller's, and gives up when the stream has not started in `ms`. */
async function streamWithStartTimeout(call: Call, options: unknown, ms: number): Promise<unknown> {
  const parent = (options as { abortSignal?: AbortSignal } | null)?.abortSignal;
  const ctrl = new AbortController();
  if (parent) {
    if (parent.aborted) ctrl.abort(parent.reason);
    else parent.addEventListener("abort", () => ctrl.abort(parent.reason), { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => { const e = startTimeout(); ctrl.abort(e); reject(e); }, ms);
  });
  const started = call({ ...(options as object), abortSignal: ctrl.signal });
  started.catch(() => {}); // a member aborted by the timer rejects later; that rejection is expected
  try {
    return await Promise.race([started, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

export function createFallbackModel(members: Array<{ id: string; model: Member["model"] }>, log: (e: FallbackEvent) => void = defaultLog, opts: FallbackOptions = {}): MastraModelConfig {
  if (members.length === 0) throw new Error("A fallback chain needs at least one model");
  const streamStartMs = opts.streamStartMs ?? STREAM_START_MS;
  const run = async (method: "doGenerate" | "doStream", options: unknown): Promise<unknown> => {
    let last: unknown;
    const parent = (options as { abortSignal?: AbortSignal } | null)?.abortSignal;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      try {
        if (method === "doStream") return await streamWithStartTimeout((o) => m.model.doStream(o), options, streamStartMs);
        return await m.model.doGenerate(options);
      } catch (e) {
        if (parent?.aborted) throw e;
        const errorClass = classifyError(e);
        if (errorClass === "other") throw e;
        const slash = m.id.indexOf("/");
        log({ provider: slash < 0 ? m.id : m.id.slice(0, slash), model: slash < 0 ? "" : m.id.slice(slash + 1), errorClass });
        last = e;
      }
    }
    throw last;
  };
  const first = members[0].model as unknown as Record<string, unknown>;
  // Metadata comes from the head of the chain; the call methods walk the chain.
  return {
    specificationVersion: first.specificationVersion ?? "v2",
    provider: first.provider ?? "free-chain",
    modelId: members.map((m) => m.id).join(">"),
    supportedUrls: first.supportedUrls ?? {},
    defaultObjectGenerationMode: first.defaultObjectGenerationMode ?? "json",
    supportsStructuredOutputs: first.supportsStructuredOutputs ?? true,
    doGenerate: (o: unknown) => run("doGenerate", o),
    doStream: (o: unknown) => run("doStream", o),
  } as unknown as MastraModelConfig;
}
