import { isAllowedFreeModel, trainingFlagOn } from "../free-models";
import type { Terms } from "./engines";
import { hostFrom } from "./names";
import { TargetError, type AnswerTarget, type AskOpts, type AskResult } from "./targets";
import type { Citation } from "./types";

/**
 * The four official answer-engine APIs, called over HTTPS with fetch (no SDK, so no answer text reaches a trace and the host is fixed).
 * Request and response shapes follow each provider's documented web-search API; they are checked against one recorded response per
 * engine at V2-f, the first paid run. The key goes in a header, never in a URL, a log line or an error.
 */
const MAX_TEXT = 20_000;
const MAX_LIST = 50;
const DEFAULTS: Record<string, { typical: number; worst: number }> = { OPENAI: { typical: 0.02, worst: 0.05 }, ANTHROPIC: { typical: 0.02, worst: 0.05 }, GEMINI: { typical: 0.01, worst: 0.04 }, PERPLEXITY: { typical: 0.01, worst: 0.03 }, GEMINI_UNGROUNDED: { typical: 0, worst: 0 } };

const num = (v: string | undefined): number | undefined => { const n = Number(v); return v?.trim() && Number.isFinite(n) && n >= 0 ? n : undefined; };
const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const int = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

const TRACKING = /^(utm_|fbclid$|gclid$|mc_eid$)/i;
/** http(s) only, no tracking parameters, no fragment, at most 2000 characters. */
export function cleanUrl(raw: string): string | undefined {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" && u.protocol !== "http:") return undefined;
    for (const k of [...u.searchParams.keys()]) if (TRACKING.test(k)) u.searchParams.delete(k);
    u.hash = "";
    const s = u.toString();
    return s.length <= 2000 ? s : undefined;
  } catch { return undefined; }
}

function citationsFrom(items: { url: string; title?: string; domain?: string; keepUrl?: boolean }[]): Citation[] {
  const seen = new Set<string>();
  const out: Citation[] = [];
  for (const it of items) {
    const url = it.keepUrl ? cleanUrlKeepQuery(it.url) : cleanUrl(it.url);
    if (!url || seen.has(url) || out.length >= MAX_LIST) continue;
    const domain = (it.domain && hostFrom(it.domain)) || hostFrom(url);
    if (!domain) continue;
    seen.add(url);
    out.push({ url, ...(it.title ? { title: it.title.slice(0, 300) } : {}), domain, index: out.length });
  }
  return out;
}
/** Redirect links (Gemini grounding) carry their meaning in the path, so only the scheme and length are checked. */
function cleanUrlKeepQuery(raw: string): string | undefined {
  try { const u = new URL(raw.trim()); return (u.protocol === "https:" || u.protocol === "http:") && raw.length <= 2000 ? u.toString() : undefined; } catch { return undefined; }
}
const queries = (qs: unknown[]): string[] => [...new Set(qs.map((q) => str(q).replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean))].slice(0, 30);

/**
 * Why an engine call failed, for the operator: the host, the HTTP status and the provider's short error code (an enum such as NOT_FOUND
 * or RESOURCE_EXHAUSTED). Never the message, the key, the request or any answer text.
 */
async function logHttpFailure(url: string, res: Response): Promise<void> {
  let code: string | undefined;
  try {
    const body = rec(await res.clone().json());
    const err = rec(body.error);
    const raw = err.status ?? err.type ?? err.code;
    if (typeof raw === "string" && /^[A-Za-z_]{1,64}$/.test(raw)) code = raw;
  } catch { /* not JSON: the status alone is logged */ }
  console.warn(JSON.stringify({ event: "vis_engine_http", host: new URL(url).host, status: res.status, ...(code ? { code } : {}) }));
}

async function postJson(fetchFn: typeof fetch, url: string, headers: Record<string, string>, body: unknown, opts: AskOpts): Promise<Record<string, unknown>> {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, opts.timeoutMs ?? 60_000);
  const onAbort = () => ctrl.abort();
  opts.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    let res: Response;
    try {
      res = await fetchFn(url, { method: "POST", headers: { "content-type": "application/json", ...headers }, body: JSON.stringify(body), signal: ctrl.signal, redirect: "error", cache: "no-store" } as RequestInit);
    } catch { throw new TargetError(timedOut ? "engine_timeout" : "engine_error"); }
    if (!res.ok) await logHttpFailure(url, res);
    if (res.status === 401 || res.status === 403) throw new TargetError("auth");
    if (res.status === 429) throw new TargetError("rate_limited");
    if (!res.ok) throw new TargetError("engine_error");
    const json = await res.json().catch(() => undefined);
    if (json === undefined) throw new TargetError("engine_error");
    return rec(json);
  } finally {
    clearTimeout(timer);
    opts.signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * Perplexity's Agent API (POST /v1/agent) replaced Sonar Chat Completions, whose support ended on 2026-09-27 (docs read 2026-11-19).
 * VIS_MODEL_PERPLEXITY holds an effort level ("fast", "low", or a pinned "fast@<version>"), a legacy Sonar name (mapped to the effort
 * the migration guide suggests), or a provider/model id, which the docs say needs the web_search tool to search the web.
 */
const SONAR_EFFORT: Record<string, string> = { sonar: "fast", "sonar-pro": "fast", "sonar-reasoning-pro": "low", "sonar-deep-research": "high" };
function perplexityBody(model: string, input: string): Record<string, unknown> {
  if (model.includes("/")) return { model, input, max_output_tokens: 1200, tools: [{ type: "web_search" }] };
  return { effort: SONAR_EFFORT[model] ?? model, input, max_output_tokens: 1200 };
}

/**
 * H34a (founder approval 2026-11-19): per-provider terms. OpenAI, Anthropic and Perplexity are internal_test_only before launch (terms review
 * with an advisor first); Gemini is blocked, because the Grounding with Google Search terms forbid caching or analysing grounded results (#170).
 */
type Env = Record<string, string | undefined>;
/** `refusal` names the first failed part of an extra gate (a reason id, never a value); null when the gate holds. */
type Spec = { key: string; id: string; engineId: string; envKey: string; envModel: string; terms: Terms; refusal?: (env: Env) => string | null };
/**
 * gemini-ungrounded (brief 2026-11-19): a test engine on the Gemini free tier with no Google Search grounding, so the grounding terms do not apply
 * and no citations come back. The free tier trains on prompts (#136), so it is configured only with DEPLOY_ENV=development and the training opt-in.
 * Its default price is $0, so the model must be on the free Gemini allowlist (free-models.ts, bare id): any other id is refused (PR #230 QA).
 */
export function ungroundedRefusal(env: Env): string | null {
  if (env.DEPLOY_ENV?.trim() !== "development") return "deploy_env";
  if (!trainingFlagOn(env)) return "training_opt_in";
  if (!env.GOOGLE_GENERATIVE_AI_API_KEY?.trim()) return "key";
  const model = env.VIS_MODEL_GEMINI_UNGROUNDED?.trim() ?? "";
  if (!model) return "model";
  return isAllowedFreeModel(`google/${model}`) ? null : "model_not_free";
}
/** Names only: the target, the reason id and, for a bad model, the setting's name. Never its value or the key. */
const logNotConfigured = (target: string, reason: string, setting?: string): void =>
  console.warn(JSON.stringify({ event: "vis_engine_not_configured", target, reason, ...(setting ? { setting } : {}) }));
const SPECS: Spec[] = [
  { key: "OPENAI", id: "openai", engineId: "chatgpt", envKey: "OPENAI_API_KEY", envModel: "VIS_MODEL_OPENAI", terms: "internal_test_only" },
  { key: "ANTHROPIC", id: "anthropic", engineId: "claude", envKey: "ANTHROPIC_API_KEY", envModel: "VIS_MODEL_ANTHROPIC", terms: "internal_test_only" },
  { key: "GEMINI", id: "gemini", engineId: "gemini", envKey: "GOOGLE_GENERATIVE_AI_API_KEY", envModel: "VIS_MODEL_GEMINI", terms: "blocked" },
  { key: "PERPLEXITY", id: "perplexity", engineId: "perplexity", envKey: "PERPLEXITY_API_KEY", envModel: "VIS_MODEL_PERPLEXITY", terms: "internal_test_only" },
  { key: "GEMINI_UNGROUNDED", id: "gemini-ungrounded", engineId: "gemini-ungrounded", envKey: "GOOGLE_GENERATIVE_AI_API_KEY", envModel: "VIS_MODEL_GEMINI_UNGROUNDED", terms: "internal_test_only", refusal: ungroundedRefusal },
];

export function buildApiTargets(env: Env, fetchFn: typeof fetch): AnswerTarget[] {
  return SPECS.map((s) => {
    const key = env[s.envKey]?.trim() ?? "";
    const model = env[s.envModel]?.trim() ?? "";
    const typicalUsd = num(env[`VIS_PRICE_${s.key}_USD`]) ?? DEFAULTS[s.key].typical;
    const worstUsd = Math.max(typicalUsd, num(env[`VIS_WORST_${s.key}_USD`]) ?? DEFAULTS[s.key].worst);
    const refused = s.refusal?.(env) ?? null;
    if (refused === "model_not_free") logNotConfigured(s.id, refused, s.envModel);
    const call = (prompt: { text: string }, opts: AskOpts): Promise<Omit<AskResult, "costUsd">> => {
      if (!s.refusal) return ask[s.key](fetchFn, key, model, prompt.text, opts);
      // A gated target re-checks its gate on every call, then uses the key and model it just checked, never the ones read at boot.
      const why = s.refusal(env);
      if (why) { logNotConfigured(s.id, why); return Promise.reject(new TargetError("engine_error")); }
      return ask[s.key](fetchFn, env[s.envKey]?.trim() ?? "", env[s.envModel]?.trim() ?? "", prompt.text, opts);
    };
    return {
      id: s.id, engineId: s.engineId, surface: "api" as const, terms: s.terms, price: { typicalUsd, worstUsd }, cadence: "weekly" as const, configured: key !== "" && model !== "" && refused === null,
      async ask(prompt, _ctx, opts) {
        const r = await call(prompt, opts);
        return { ...r, text: r.text.trim().slice(0, MAX_TEXT), costUsd: typicalUsd };
      },
    };
  });
}

const ask: Record<string, (f: typeof fetch, key: string, model: string, text: string, o: AskOpts) => Promise<Omit<AskResult, "costUsd">>> = {
  async OPENAI(f, key, model, text, o) {
    const j = await postJson(f, "https://api.openai.com/v1/responses", { authorization: `Bearer ${key}` }, { model, input: text, tools: [{ type: "web_search" }], max_output_tokens: 1200, store: false }, o);
    const qs: unknown[] = [];
    const cites: { url: string; title?: string }[] = [];
    let out = "";
    for (const item of arr(j.output).map(rec)) {
      if (item.type === "web_search_call") qs.push(rec(item.action).query);
      if (item.type === "message") for (const c of arr(item.content).map(rec)) {
        if (c.type !== "output_text") continue;
        out += str(c.text);
        for (const a of arr(c.annotations).map(rec)) if (a.type === "url_citation") cites.push({ url: str(a.url), title: str(a.title) || undefined });
      }
    }
    const u = rec(j.usage);
    return { text: out, citations: citationsFrom(cites), sources: [], searchQueries: queries(qs), modelVersion: str(j.model) || model, inputTokens: int(u.input_tokens), outputTokens: int(u.output_tokens) };
  },
  async ANTHROPIC(f, key, model, text, o) {
    const j = await postJson(f, "https://api.anthropic.com/v1/messages", { "x-api-key": key, "anthropic-version": "2023-06-01" }, { model, max_tokens: 1200, messages: [{ role: "user", content: text }], tools: [{ type: "web_search_20250305", name: "web_search", max_uses: 1 }] }, o);
    const qs: unknown[] = [];
    const cited: { url: string; title?: string }[] = [];
    const found: { url: string; title?: string }[] = [];
    let out = "";
    for (const b of arr(j.content).map(rec)) {
      if (b.type === "server_tool_use") qs.push(rec(b.input).query);
      else if (b.type === "web_search_tool_result") for (const r of arr(b.content).map(rec)) found.push({ url: str(r.url), title: str(r.title) || undefined });
      else if (b.type === "text") {
        out += str(b.text);
        for (const c of arr(b.citations).map(rec)) cited.push({ url: str(c.url), title: str(c.title) || undefined });
      }
    }
    const citations = citationsFrom(cited);
    const citedUrls = new Set(citations.map((c) => c.url));
    const sources = citationsFrom(found).filter((c) => !citedUrls.has(c.url)).map((c) => ({ url: c.url, ...(c.title ? { title: c.title } : {}) }));
    const u = rec(j.usage);
    return { text: out, citations, sources, searchQueries: queries(qs), modelVersion: str(j.model) || model, inputTokens: int(u.input_tokens), outputTokens: int(u.output_tokens) };
  },
  async GEMINI(f, key, model, text, o) {
    const j = await postJson(f, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { "x-goog-api-key": key }, { contents: [{ role: "user", parts: [{ text }] }], tools: [{ google_search: {} }], generationConfig: { maxOutputTokens: 1200 } }, o);
    const cand = rec(arr(j.candidates)[0]);
    const out = arr(rec(cand.content).parts).map((p) => str(rec(p).text)).join("");
    const meta = rec(cand.groundingMetadata);
    const cites = arr(meta.groundingChunks).map((c) => rec(rec(c).web)).map((w) => ({ url: str(w.uri), title: str(w.title) || undefined, domain: str(w.title), keepUrl: true }));
    const u = rec(j.usageMetadata);
    return { text: out, citations: citationsFrom(cites), sources: [], searchQueries: queries(arr(meta.webSearchQueries)), modelVersion: str(j.modelVersion) || model, inputTokens: int(u.promptTokenCount), outputTokens: int(u.candidatesTokenCount) };
  },
  async GEMINI_UNGROUNDED(f, key, model, text, o) {
    // No tools: the model answers from its own weights. Grounding metadata, if any came back, is ignored on purpose.
    const j = await postJson(f, `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { "x-goog-api-key": key }, { contents: [{ role: "user", parts: [{ text }] }], generationConfig: { maxOutputTokens: 1200 } }, o);
    const cand = rec(arr(j.candidates)[0]);
    const out = arr(rec(cand.content).parts).map((p) => str(rec(p).text)).join("");
    const u = rec(j.usageMetadata);
    return { text: out, citations: [], sources: [], searchQueries: [], modelVersion: str(j.modelVersion) || model, inputTokens: int(u.promptTokenCount), outputTokens: int(u.candidatesTokenCount) };
  },
  async PERPLEXITY(f, key, model, text, o) {
    const j = await postJson(f, "https://api.perplexity.ai/v1/agent", { authorization: `Bearer ${key}` }, perplexityBody(model, text), o);
    const qs: unknown[] = [];
    const results = new Map<number, { url: string; title?: string }>();
    const annotated: { url: string; title?: string }[] = [];
    let out = "";
    for (const item of arr(j.output).map(rec)) {
      if (item.type === "search_results") {
        qs.push(...arr(item.queries));
        for (const r of arr(item.results).map(rec)) if (typeof r.id === "number" && !results.has(r.id)) results.set(r.id, { url: str(r.url), title: str(r.title) || undefined });
      } else if (item.type === "message") for (const c of arr(item.content).map(rec)) {
        if (c.type !== "output_text") continue;
        out += str(c.text);
        for (const a of arr(c.annotations).map(rec)) if (a.type === "url_citation") annotated.push({ url: str(a.url), title: str(a.title) || undefined });
      }
    }
    // Marker [n] (effort fast) or [web:n] (low and up) points at the search result whose id is n.
    const marked = [...out.matchAll(/\[(?:web:)?(\d{1,3})\]/g)].flatMap((m) => results.get(Number(m[1])) ?? []);
    const citations = citationsFrom([...annotated, ...marked]);
    const citedUrls = new Set(citations.map((c) => c.url));
    const sources = citationsFrom([...results.values()]).filter((c) => !citedUrls.has(c.url)).map((c) => ({ url: c.url, ...(c.title ? { title: c.title } : {}) }));
    const u = rec(j.usage);
    return { text: out, citations, sources, searchQueries: queries(qs), modelVersion: str(j.model) || model, inputTokens: int(u.input_tokens), outputTokens: int(u.output_tokens) };
  },
};
