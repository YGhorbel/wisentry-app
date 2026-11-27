import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import { BriefSchema, ExtractionSchema, type Extraction } from "./schema";
import { applySuggestionsLate, buildDraft, normalizeUrl, verifyQuotes, type Suggestions } from "./pipeline";
import { scanForInjection } from "./injection";
import { cleanHtml, cleanRendered } from "./clean";
import type { Render } from "./render-client";
import { hashText, hashUrl, type PageCache } from "./cache";
import type { FetchResult } from "./fetch";
import type { BriefService } from "./service";
import { logFailure } from "./log";
import type { Repair } from "./salvage";
import { chargeBrief } from "./charge";
import type { SpendDeps } from "../spend/project-budget";

export type Usage = { inputTokens: number; outputTokens: number };
export type ExtractOutcome =
  | { kind: "ok"; extraction: Extraction; usage?: Usage; repairs?: Repair[] } // repairs: fields rescued one by one (salvage.ts)
  | { kind: "tripwire"; usage?: Usage }
  | { kind: "fallback"; usage?: Usage; rawText?: string } // rawText only when the eval asks for it (makeExtract keepRaw)
  | { kind: "error"; cause?: string; usage?: Usage };
export type SuggestOutcome = { kind: "ok"; suggestions: Suggestions; usage?: Usage } | { kind: "error"; cause?: string; usage?: Usage };

/** Everything the workflow touches outside itself. Tests pass fakes; production passes real agents. */
export type BriefDeps = {
  fetchPage: (url: string) => Promise<FetchResult>;
  /** Optional headless-browser fallback, used only when plain HTTP returns a JavaScript shell. Never used around a failed fetch. */
  render?: Render;
  cache: PageCache;
  /** `signal` fires when a cap expires or the run is cancelled (the founder left): the model call should stop and stop spending. */
  extract: (page: { text: string; lang?: string }, opts?: { signal?: AbortSignal }) => Promise<ExtractOutcome>;
  suggest: (brief: { product?: string; oneLiner?: string; audience?: string; problem?: string }, opts?: { signal?: AbortSignal }) => Promise<SuggestOutcome>;
  service: BriefService;
  now: () => Date;
  models?: { extractor: string; detector: string; suggester: string };
  /** Value-support rules in `verifyQuotes`; on by default. The eval turns them off only to re-score stored outputs with the older rules. */
  verifySupport?: boolean;
  /** Hard caps. `siteMs` covers everything up to the saved draft (default 30 s); `suggestMs` the optional suggestions (default 20 s). */
  limits?: { siteMs?: number; suggestMs?: number };
  /** Monthly spend record (P07). When set, the extractor and the suggester are charged to it and refused at the limit; without it they only keep their time boxes. */
  spend?: SpendDeps;
};

export const DEFAULT_SITE_MS = 30_000;
export const DEFAULT_SUGGEST_MS = 20_000;

class Overrun extends Error {}
/** Runs `run` against a timer. On expiry the call is told to stop (its signal aborts) and its result is dropped. `outer` aborts it too. */
async function within<T>(ms: number, run: (signal: AbortSignal) => Promise<T>, outer?: AbortSignal): Promise<T> {
  const ctrl = new AbortController();
  const p = run(outer ? AbortSignal.any([ctrl.signal, outer]) : ctrl.signal);
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<never>((_, rej) => { timer = setTimeout(() => { ctrl.abort(); rej(new Overrun()); }, Math.max(1, ms)); })]);
  } finally {
    clearTimeout(timer);
    p.catch(() => {}); // a late failure of the abandoned call is not an unhandled rejection
  }
}

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const LASTING_RENDER_FAILURES = new Set(["still_shell", "robots_disallowed", "blocked_address", "invalid_url", "bad_content_type", "too_large", "http_error"]);

const Reason = z.enum([
  "invalid_url", "blocked_address", "robots_disallowed", "robots_unreachable", "too_many_redirects", "too_large", "timeout", "bad_content_type",
  "http_error", "network_error", "dns_error", "js_shell", "empty_page", "injection_suspected", "extraction_failed", "nothing_found",
]);
export type NeedsDescriptionReason = z.infer<typeof Reason>;

const Metrics = z.object({
  steps: z.array(z.object({ name: z.string(), ms: z.number() })),
  cached: z.boolean(),
  jsShell: z.boolean(),
  rendered: z.boolean().optional(),
  renderFailure: z.string().optional(),
  invented: z.array(z.string()),
  /** "field:rule" for every rejection, so a report can say which check fired. */
  inventedRules: z.array(z.string()).optional(),
  repairs: z.array(z.string()).optional(), // "<field>:<reason>" from salvageExtraction, ids only
  inputTokens: z.number(),
  outputTokens: z.number(),
  fetchFailure: z.string().optional(),
  failureCause: z.string().optional(),
  models: z.object({ extractor: z.string(), detector: z.string(), suggester: z.string() }).optional(),
});
export type BriefMetrics = z.infer<typeof Metrics>;

const Input = z.object({ projectId: z.string().min(1), url: z.string().min(1).max(2048) });
const Result = z.object({ status: z.enum(["brief", "needs_description"]), reason: Reason.optional(), brief: BriefSchema.optional(), metrics: Metrics });
export type BriefFromSiteResult = z.infer<typeof Result>;

// One carried state object; every step reads what it needs and returns the whole state.
const State = z.object({
  projectId: z.string(),
  url: z.string(),
  startedAt: z.number().optional(),
  failure: Reason.optional(),
  normalizedUrl: z.string().optional(),
  finalUrl: z.string().optional(),
  text: z.string().optional(),
  lang: z.string().optional(),
  fetchedAt: z.string().optional(),
  extraction: ExtractionSchema.optional(),
  draft: BriefSchema.optional(),
  suggestions: z.object({ targetCommunities: z.array(z.string()), keywords: z.array(z.string()), negativeKeywords: z.array(z.string()) }).optional(),
  brief: BriefSchema.optional(),
  metrics: Metrics,
});
type S = z.infer<typeof State>;

const emptyMetrics = (): BriefMetrics => ({ steps: [], cached: false, jsShell: false, rendered: false, invented: [], inputTokens: 0, outputTokens: 0 });
const fail = (s: S, reason: NeedsDescriptionReason): S => ({ ...s, failure: reason });
const addUsage = (m: BriefMetrics, u?: Usage): BriefMetrics => ({ ...m, inputTokens: m.inputTokens + (u?.inputTokens ?? 0), outputTokens: m.outputTokens + (u?.outputTokens ?? 0) });

export function createBriefFromSiteWorkflow(deps: BriefDeps, rec?: RunRecordDeps) {
  /** `wfRunId` is the Mastra run id, passed to the spend record (H18). */
  type StepFn = (s: S, abort?: AbortSignal, wfRunId?: string) => Promise<S>;
  const timed = (name: string, fn: StepFn) => async (s: S, abort?: AbortSignal, wfRunId?: string): Promise<S> => {
    if (s.failure) return s; // a failed run skips the remaining steps
    const t0 = Date.now();
    const out = await fn(s, abort, wfRunId);
    return { ...out, metrics: { ...out.metrics, steps: [...out.metrics.steps, { name, ms: Date.now() - t0 }] } };
  };
  const step = (id: string, fn: StepFn) =>
    createStep({ id, inputSchema: State, outputSchema: State, execute: async ({ inputData, abortSignal, runId }) => timed(id, fn)(inputData, abortSignal, runId) });
  /** A step that must finish inside what is left of the site budget; otherwise the run ends as `needs_description: timeout`. */
  const siteMs = deps.limits?.siteMs ?? DEFAULT_SITE_MS;
  const capped = (id: string, fn: (s: S, signal: AbortSignal, wfRunId?: string) => Promise<S>) =>
    step(id, async (s, abort, wfRunId) => {
      const left = siteMs - (Date.now() - (s.startedAt ?? Date.now()));
      if (left <= 0) return { ...fail(s, "timeout"), metrics: { ...s.metrics, failureCause: `timeout:${id}` } }; // out of budget: do not even start
      try {
        return await within(left, (signal) => fn(s, signal, wfRunId), abort);
      } catch (e) {
        if (!(e instanceof Overrun)) throw e;
        logFailure("brief.timeout", { code: id });
        return { ...fail(s, "timeout"), metrics: { ...s.metrics, failureCause: `timeout:${id}` } };
      }
    });

  const start = createStep({
    id: "normalizeUrl",
    inputSchema: Input,
    outputSchema: State,
    execute: async ({ inputData }): Promise<S> => {
      const base: S = { projectId: inputData.projectId, url: inputData.url, startedAt: Date.now(), metrics: { ...emptyMetrics(), models: deps.models } };
      const n = normalizeUrl(inputData.url);
      return n ? { ...base, normalizedUrl: n } : fail(base, "invalid_url");
    },
  });

  const fetchClean = capped("fetchAndClean", async (s) => {
    const key = hashUrl(s.normalizedUrl!);
    // The cache is an optimisation: a broken cache is a miss, not a failed run.
    let hit = await deps.cache.get(key, deps.now()).catch((e) => (logFailure("cache.get", e), null));
    // A shell cached before a renderer existed (or after a transient render failure) deserves another try.
    if (hit?.jsShell && deps.render && !hit.renderTried) hit = null;
    if (hit) {
      const m = { ...s.metrics, cached: true, jsShell: hit.jsShell, rendered: hit.rendered === true };
      if (hit.jsShell) return { ...fail(s, "js_shell"), metrics: m };
      return { ...s, finalUrl: hit.finalUrl, text: hit.text, lang: hit.lang, fetchedAt: hit.fetchedAt, metrics: m };
    }
    const res = await deps.fetchPage(s.normalizedUrl!);
    if (!res.ok) return { ...fail(s, res.reason), metrics: { ...s.metrics, fetchFailure: res.reason } };
    let page = cleanHtml(res.html);
    let finalUrl = res.finalUrl;
    let metrics = { ...s.metrics, jsShell: page.jsShell };
    let rendered = false;
    if (page.jsShell && deps.render) {
      // A shell is the only reason to render. A refused or failed fetch above never reaches this line.
      const t0 = Date.now();
      const out = await deps.render(s.normalizedUrl!).catch((e) => (logFailure("render", e), { ok: false as const, reason: "render_failed" }));
      metrics = { ...metrics, steps: [...metrics.steps, { name: "render", ms: Date.now() - t0 }] };
      if (out.ok) {
        const r = cleanRendered(out.html, out.visibleText);
        if (!r.jsShell) (page = r, finalUrl = out.finalUrl, rendered = true, metrics = { ...metrics, jsShell: false, rendered: true });
        else metrics = { ...metrics, renderFailure: "still_shell" };
      } else metrics = { ...metrics, renderFailure: out.reason };
    }
    const fetchedAt = deps.now().toISOString();
    // A shell is remembered only when the answer is final: no renderer exists, or rendering gave a lasting "no" (robots, still empty...).
    // A timeout, a busy fetcher or a crash is transient, so it is not cached and the next request tries again.
    const lasting = !deps.render || rendered || metrics.renderFailure === undefined || LASTING_RENDER_FAILURES.has(metrics.renderFailure);
    if (!page.jsShell || lasting) {
      await deps.cache.put(key, { finalUrl, title: page.title, lang: page.lang, text: page.text, textHash: hashText(page.text), truncated: page.truncated, jsShell: page.jsShell, rendered, renderTried: !!deps.render, fetchedAt }, CACHE_TTL_MS).catch((e) => logFailure("cache.put", e));
    }
    // An empty body is almost always a script-rendered page, so it counts as a JS shell (this list decides if a render fetcher is needed).
    if (page.jsShell) return { ...fail(s, "js_shell"), metrics };
    if (page.text.trim().length === 0) return { ...fail(s, "empty_page"), metrics };
    return { ...s, finalUrl, text: page.text, lang: page.lang, fetchedAt, metrics };
  });

  const guard = step("injectionCheck", async (s) => (scanForInjection(s.text!).length > 0 ? fail(s, "injection_suspected") : s));

  const extractStep = capped("extract", async (s, signal, wfRunId) => {
    const c = await chargeBrief(deps.spend, s.projectId, "extract", deps.models?.extractor, () => deps.extract({ text: s.text!, lang: s.lang }, { signal }), (o) => o.usage, wfRunId);
    if (!c.ok) return { ...fail(s, "extraction_failed"), metrics: { ...s.metrics, failureCause: c.reason } }; // at the limit: no model call, the founder describes the product
    const out = c.value;
    const spent = addUsage(s.metrics, out.usage);
    if (out.kind === "tripwire") return { ...fail(s, "injection_suspected"), metrics: spent };
    if (out.kind !== "ok") return { ...fail(s, "extraction_failed"), metrics: { ...spent, failureCause: out.kind === "error" ? out.cause ?? "error" : out.kind } };
    const verified = verifyQuotes(out.extraction, s.text!, { support: deps.verifySupport !== false });
    const m = { ...spent, invented: verified.invented, inventedRules: verified.reasons.map((r) => `${r.field}:${r.rule}`), ...(out.repairs?.length ? { repairs: out.repairs.map((r) => `${r.field}:${r.reason}`) } : {}) };
    const allMissing = Object.values(verified.extraction).every((f) => f.status === "missing");
    if (allMissing) return { ...fail(s, "nothing_found"), metrics: m };
    return { ...s, extraction: verified.extraction, metrics: m };
  });

  const merge = step("merge", async (s) => ({
    ...s,
    draft: buildDraft({ projectId: s.projectId, sourceUrl: s.finalUrl ?? s.normalizedUrl!, lang: s.lang, extraction: s.extraction!, fetchedAt: s.fetchedAt! }),
  }));

  const suggest = step("suggestSources", async (s, abort, wfRunId) => {
    const v = (f: { value?: unknown }) => (typeof f.value === "string" ? f.value : undefined);
    const d = s.brief!;
    // Suggestions are optional, so a slow model costs the founder nothing: the draft is already out and stays as it is.
    const c = await chargeBrief(deps.spend, s.projectId, "suggest", deps.models?.suggester, () => within(deps.limits?.suggestMs ?? DEFAULT_SUGGEST_MS, (signal) => deps.suggest({ product: v(d.product), oneLiner: v(d.oneLiner), audience: v(d.audience), problem: v(d.problem) }, { signal }), abort)
      .catch((e) => (e instanceof Overrun ? { kind: "error" as const, cause: "timeout" } : Promise.reject(e))) as Promise<SuggestOutcome>, (o) => o.usage, wfRunId);
    if (!c.ok) return { ...s, metrics: { ...s.metrics, failureCause: `suggest:${c.reason}` } }; // at the limit: the Brief goes out without suggestions
    const out = c.value;
    // Suggestions are optional: if they fail the Brief is still returned, without them.
    if (out.kind !== "ok") return { ...s, metrics: addUsage({ ...s.metrics, failureCause: out.kind === "error" ? `suggest:${out.cause ?? "error"}` : s.metrics.failureCause }, out.usage) };
    return { ...s, suggestions: out.suggestions, metrics: addUsage(s.metrics, out.usage) };
  });

  // The draft is saved (and shown) as soon as it exists; suggestions come later and are merged onto whatever is latest by then.
  const persistDraft = step("persistDraft", async (s) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return { ...s, brief: await deps.service.appendVersion(s.draft!) };
      } catch (e) {
        const clash = typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505"; // two appends raced for the same version
        logFailure("persist", e);
        if (!clash || attempt >= 1) throw e; // a lost Brief is not silent: the run fails
      }
    }
  });

  const persistSuggestions = step("persistSuggestions", async (s) => {
    if (!s.suggestions) return s;
    for (let attempt = 0; ; attempt++) {
      try {
        const latest = (await deps.service.latest(s.projectId)) ?? s.brief!;
        const merged = applySuggestionsLate(latest, s.suggestions);
        return merged ? { ...s, brief: await deps.service.appendVersion({ ...merged, createdBy: "site" }) } : { ...s, brief: latest };
      } catch (e) {
        const clash = typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505";
        logFailure("persist", e);
        if (!clash || attempt >= 1) throw e;
      }
    }
  });

  const finish = createStep({
    id: "result",
    inputSchema: State,
    outputSchema: Result,
    execute: async ({ inputData }): Promise<BriefFromSiteResult> =>
      inputData.failure || !inputData.brief
        ? { status: "needs_description", reason: inputData.failure ?? "extraction_failed", metrics: inputData.metrics }
        : { status: "brief", brief: inputData.brief, metrics: inputData.metrics },
  });

  return createWorkflow({ id: "briefFromSite", inputSchema: Input, outputSchema: Result, options: runRecordOptions(rec, { runKind: "brief", trigger: "founder" }) })
    .then(start).then(fetchClean).then(guard).then(extractStep).then(merge).then(persistDraft).then(suggest).then(persistSuggestions).then(finish)
    .commit();
}
