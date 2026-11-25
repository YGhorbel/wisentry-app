import type { MastraModelConfig } from "@mastra/core/llm";

/**
 * A language model that tries an ordered chain. It moves to the next member only on rate limits (429), server errors (5xx), timeouts,
 * a dead or withdrawn id (404, 410: free models disappear without notice) and a request too large for that model (413);
 * a 400, a validation error or any content error is thrown at once, because another model would not fix it and would hide the bug.
 * A stream that has not started after `streamStartMs`, or a generate that has not finished after `generateMs`, counts as a timeout: that
 * member's request is aborted and the next member is tried. A caller abort is never retried.
 * Only the start of a call is covered: an error in the middle of a stream is not retried.
 * Logs carry the provider, the model and the error class, never a prompt, a message or a key.
 */
type Call = (options: unknown) => Promise<unknown>;
type Member = { id: string; model: { doGenerate: Call; doStream: Call } };
export type FallbackEvent = { provider: string; model: string; errorClass: ErrorClass };
export type ErrorClass = "rate_limit" | "server_error" | "timeout" | "unavailable" | "too_large" | "other";
/** The member that answered (step 10, R5). For a stream, "answered" means its stream started. Ids only, never text. */
export type AnswerEvent = { provider: string; model: string; position: number };
export type FallbackOptions = {
  streamStartMs?: number;
  generateMs?: number;
  /** Called once per call that succeeds. The default writes one `model answered` info line, and only when position > 0 (a fallback happened). */
  onAnswer?: (e: AnswerEvent) => void;
};
/** How long a member may take to start its stream before the next one is tried, unless GUIDE_STREAM_START_TIMEOUT_MS says otherwise. */
export const STREAM_START_MS = 20_000;
export const STREAM_START_ENV = "GUIDE_STREAM_START_TIMEOUT_MS";

/** A whole number of ms from `env[name]`: unset or blank keeps `fallback`; anything but a positive whole number stops the caller. */
function positiveMsFromEnv(env: Record<string, string | undefined>, name: string, fallback: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!/^[0-9]+$/.test(raw) || !Number.isSafeInteger(n) || n <= 0) throw new Error(`${name} must be a positive integer of milliseconds (default ${fallback})`);
  return n;
}

/** The stream-start timeout from the environment: unset or blank keeps the default; anything but a positive whole number of ms stops the caller. */
export const streamStartMsFromEnv = (env: Record<string, string | undefined> = process.env): number => positiveMsFromEnv(env, STREAM_START_ENV, STREAM_START_MS);

/**
 * How long one member's doGenerate may run before it is aborted and the next is tried. 20 s fits inside the answer step cap (45 s, room
 * for a second link) but not the router's (10 s): a short-step caller passes `generateMs`. A generate is the whole reply, so it is not lower.
 */
export const GENERATE_MS = 20_000;
export const GENERATE_ENV = "FALLBACK_GENERATE_TIMEOUT_MS";
/** The generate timeout from the environment, validated like the stream-start one. */
export const generateMsFromEnv = (env: Record<string, string | undefined> = process.env): number => positiveMsFromEnv(env, GENERATE_ENV, GENERATE_MS);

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
const defaultOnAnswer = ({ provider, model, position }: AnswerEvent): void => {
  if (position > 0) console.info(JSON.stringify({ msg: "model answered", provider, model, position }));
};
const splitMemberId = (id: string): { provider: string; model: string } => {
  const slash = id.indexOf("/");
  return { provider: slash < 0 ? id : id.slice(0, slash), model: slash < 0 ? "" : id.slice(slash + 1) };
};

const timeoutError = (what: string): Error => Object.assign(new Error(`model ${what} in time`), { name: "TimeoutError" });

/** Calls a member with its own abort signal, linked to the caller's; after `ms` it aborts that request and rejects with a TimeoutError. */
async function callWithTimeout(call: Call, options: unknown, ms: number, what: string): Promise<unknown> {
  const parent = (options as { abortSignal?: AbortSignal } | null)?.abortSignal;
  const ctrl = new AbortController();
  // Removed in `finally`: a caller signal reused across many calls must not collect one listener per call.
  const onAbort = (): void => ctrl.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) ctrl.abort(parent.reason);
    else parent.addEventListener("abort", onAbort, { once: true });
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    // Reject first, then abort: a member that rejects on abort with its own error must not win the race and hide the timeout.
    timer = setTimeout(() => { const e = timeoutError(what); reject(e); ctrl.abort(e); }, ms);
  });
  try {
    // Called inside the `try`, still synchronously (a member must see a caller abort that follows at once): a member that throws
    // synchronously is handled like a rejection, and `finally` still clears the timer and the listener.
    const started = call({ ...(options as object), abortSignal: ctrl.signal });
    started.catch(() => {}); // a member aborted by the timer rejects later; that rejection is expected
    return await Promise.race([started, timedOut]);
  } finally {
    clearTimeout(timer);
    parent?.removeEventListener("abort", onAbort);
  }
}

export function createFallbackModel(members: Array<{ id: string; model: Member["model"] }>, log: (e: FallbackEvent) => void = defaultLog, opts: FallbackOptions = {}): MastraModelConfig {
  if (members.length === 0) throw new Error("A fallback chain needs at least one model");
  const streamStartMs = opts.streamStartMs ?? streamStartMsFromEnv();
  const generateMs = opts.generateMs ?? generateMsFromEnv();
  const onAnswer = opts.onAnswer ?? defaultOnAnswer;
  const run = async (method: "doGenerate" | "doStream", options: unknown): Promise<unknown> => {
    let last: unknown;
    const parent = (options as { abortSignal?: AbortSignal } | null)?.abortSignal;
    for (let i = 0; i < members.length; i++) {
      const m = members[i];
      let out: unknown;
      try {
        out = method === "doStream"
          ? await callWithTimeout((o) => m.model.doStream(o), options, streamStartMs, "stream did not start")
          : await callWithTimeout((o) => m.model.doGenerate(o), options, generateMs, "generate did not finish");
      } catch (e) {
        if (parent?.aborted) throw e;
        const errorClass = classifyError(e);
        if (errorClass === "other") throw e;
        log({ ...splitMemberId(m.id), errorClass });
        last = e;
        continue;
      }
      onAnswer({ ...splitMemberId(m.id), position: i }); // outside the try: a throwing hook must not count as this member failing
      return out;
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
