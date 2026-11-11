/**
 * Development-only latency profiling (batch 3c). Off unless PROFILE_STAGES=1, and never in production.
 * Lines carry stage names, millisecond counts and token counts only: no URLs, page text, emails or idea text.
 */
const on = process.env.PROFILE_STAGES === "1" && process.env.DEPLOY_ENV !== "production";

export const profileOn = on;
/** Profiling-only: bypass fetch-cache reads so a run is cold. Rows are never deleted. */
export const bypassCache = on && process.env.PROFILE_BYPASS_CACHE === "1";

export function plog(stage: string, fields: Record<string, unknown> = {}): void {
  if (on) console.log(JSON.stringify({ p: 1, t: Date.now(), stage, ...fields }));
}

/** Runs fn and logs its wall time under `stage`. A no-op wrapper when profiling is off. */
export async function timeStage<T>(stage: string, fn: () => Promise<T>): Promise<T> {
  if (!on) return fn();
  const t0 = Date.now();
  try { return await fn(); } finally { plog(stage, { ms: Date.now() - t0 }); }
}

const KINDS: Array<[string, string]> = [
  ["extract facts about a product", "extract"],
  ["suggest where a startup", "suggest"],
  ["You read one message from a founder", "understand"],
  ["You are the Wisentry Guide", "respond"],
  ["fill in missing parts of a startup", "infer"],
];

function classify(body: string, model: string): string {
  for (const [needle, kind] of KINDS) if (body.includes(needle)) return kind;
  return /gemma/i.test(model) ? "detector" : "other";
}

const num = (x: unknown) => (typeof x === "number" ? x : 0);

function usageFrom(u: unknown): { inTok: number; outTok: number; reasoningTok?: number } | undefined {
  const x = u as { prompt_tokens?: unknown; completion_tokens?: unknown; completion_tokens_details?: { reasoning_tokens?: unknown } } | undefined;
  if (!x || (x.prompt_tokens === undefined && x.completion_tokens === undefined)) return undefined;
  const r = x.completion_tokens_details?.reasoning_tokens;
  return { inTok: num(x.prompt_tokens), outTok: num(x.completion_tokens), ...(typeof r === "number" ? { reasoningTok: r } : {}) };
}

/**
 * Wraps global fetch to time every hosted-model call: time to headers, time to first body chunk (the first token for a stream),
 * total time, and the provider's token counts including reasoning tokens when reported. Only POSTs with a JSON `model` field count.
 */
export function installModelCallProfiler(): void {
  if (!on) return;
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const body = typeof init?.body === "string" ? init.body : "";
    let model = "";
    if (init?.method?.toUpperCase() === "POST" && body.startsWith("{")) { try { model = String((JSON.parse(body) as { model?: unknown }).model ?? ""); } catch { /* not a model call */ } }
    if (!model) return orig(input, init);
    const kind = classify(body, model);
    const stream = /"stream"\s*:\s*true/.test(body);
    const t0 = Date.now();
    const res = await orig(input, init);
    const headersMs = Date.now() - t0;
    if (!res.body) { plog("model", { kind, model, stream, headersMs, totalMs: headersMs }); return res; }
    const [forCaller, forUs] = res.body.tee();
    void (async () => {
      let firstMs: number | undefined;
      let tail = "";
      let size = 0;
      try {
        const reader = forUs.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          firstMs ??= Date.now() - t0;
          size += value.length;
          tail = (tail + new TextDecoder().decode(value)).slice(-6000); // usage sits at the end of both JSON and SSE bodies
        }
      } catch { /* the caller aborted */ }
      let usage: ReturnType<typeof usageFrom>;
      const m = [...tail.matchAll(/"usage"\s*:\s*(\{(?:[^{}]|\{[^{}]*\})*\})/g)].at(-1);
      if (m) { try { usage = usageFrom(JSON.parse(m[1])); } catch { /* partial */ } }
      plog("model", { kind, model, stream, headersMs, firstChunkMs: firstMs, totalMs: Date.now() - t0, bytes: size, ...usage });
    })();
    return new Response(forCaller, { status: res.status, statusText: res.statusText, headers: res.headers });
  }) as typeof fetch;
}
