import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { BriefSchema, ExtractionSchema, type Extraction } from "./schema";
import { applySuggestions, buildDraft, normalizeUrl, verifyQuotes, type Suggestions } from "./pipeline";
import { scanForInjection } from "./injection";
import { cleanHtml } from "./clean";
import { hashText, hashUrl, type PageCache } from "./cache";
import type { FetchResult } from "./fetch";
import type { BriefService } from "./service";
import { logFailure } from "./log";

export type Usage = { inputTokens: number; outputTokens: number };
export type ExtractOutcome =
  | { kind: "ok"; extraction: Extraction; usage?: Usage }
  | { kind: "tripwire"; usage?: Usage }
  | { kind: "fallback"; usage?: Usage }
  | { kind: "error"; cause?: string; usage?: Usage };
export type SuggestOutcome = { kind: "ok"; suggestions: Suggestions; usage?: Usage } | { kind: "error"; cause?: string; usage?: Usage };

/** Everything the workflow touches outside itself. Tests pass fakes; production passes real agents. */
export type BriefDeps = {
  fetchPage: (url: string) => Promise<FetchResult>;
  cache: PageCache;
  extract: (page: { text: string; lang?: string }) => Promise<ExtractOutcome>;
  suggest: (brief: { product?: string; oneLiner?: string; audience?: string; problem?: string }) => Promise<SuggestOutcome>;
  service: BriefService;
  now: () => Date;
  models?: { extractor: string; detector: string; suggester: string };
};

export const CACHE_TTL_MS = 24 * 60 * 60 * 1000;

const Reason = z.enum([
  "invalid_url", "blocked_address", "robots_disallowed", "too_many_redirects", "too_large", "timeout", "bad_content_type",
  "http_error", "network_error", "dns_error", "js_shell", "empty_page", "injection_suspected", "extraction_failed", "nothing_found",
]);
export type NeedsDescriptionReason = z.infer<typeof Reason>;

const Metrics = z.object({
  steps: z.array(z.object({ name: z.string(), ms: z.number() })),
  cached: z.boolean(),
  jsShell: z.boolean(),
  invented: z.array(z.string()),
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
  failure: Reason.optional(),
  normalizedUrl: z.string().optional(),
  finalUrl: z.string().optional(),
  text: z.string().optional(),
  lang: z.string().optional(),
  fetchedAt: z.string().optional(),
  extraction: ExtractionSchema.optional(),
  draft: BriefSchema.optional(),
  brief: BriefSchema.optional(),
  metrics: Metrics,
});
type S = z.infer<typeof State>;

const emptyMetrics = (): BriefMetrics => ({ steps: [], cached: false, jsShell: false, invented: [], inputTokens: 0, outputTokens: 0 });
const fail = (s: S, reason: NeedsDescriptionReason): S => ({ ...s, failure: reason });
const addUsage = (m: BriefMetrics, u?: Usage): BriefMetrics => ({ ...m, inputTokens: m.inputTokens + (u?.inputTokens ?? 0), outputTokens: m.outputTokens + (u?.outputTokens ?? 0) });

export function createBriefFromSiteWorkflow(deps: BriefDeps) {
  const timed = (name: string, fn: (s: S) => Promise<S>) => async (s: S): Promise<S> => {
    if (s.failure) return s; // a failed run skips the remaining steps
    const t0 = Date.now();
    const out = await fn(s);
    return { ...out, metrics: { ...out.metrics, steps: [...out.metrics.steps, { name, ms: Date.now() - t0 }] } };
  };
  const step = (id: string, fn: (s: S) => Promise<S>) =>
    createStep({ id, inputSchema: State, outputSchema: State, execute: async ({ inputData }) => timed(id, fn)(inputData) });

  const start = createStep({
    id: "normalizeUrl",
    inputSchema: Input,
    outputSchema: State,
    execute: async ({ inputData }): Promise<S> => {
      const base: S = { projectId: inputData.projectId, url: inputData.url, metrics: { ...emptyMetrics(), models: deps.models } };
      const n = normalizeUrl(inputData.url);
      return n ? { ...base, normalizedUrl: n } : fail(base, "invalid_url");
    },
  });

  const fetchClean = step("fetchAndClean", async (s) => {
    const key = hashUrl(s.normalizedUrl!);
    // The cache is an optimisation: a broken cache is a miss, not a failed run.
    const hit = await deps.cache.get(key, deps.now()).catch((e) => (logFailure("cache.get", e), null));
    if (hit) {
      const m = { ...s.metrics, cached: true, jsShell: hit.jsShell };
      if (hit.jsShell) return { ...fail(s, "js_shell"), metrics: m };
      return { ...s, finalUrl: hit.finalUrl, text: hit.text, lang: hit.lang, fetchedAt: hit.fetchedAt, metrics: m };
    }
    const res = await deps.fetchPage(s.normalizedUrl!);
    if (!res.ok) return { ...fail(s, res.reason), metrics: { ...s.metrics, fetchFailure: res.reason } };
    const page = cleanHtml(res.html);
    const fetchedAt = deps.now().toISOString();
    await deps.cache.put(key, { finalUrl: res.finalUrl, title: page.title, lang: page.lang, text: page.text, textHash: hashText(page.text), truncated: page.truncated, jsShell: page.jsShell, fetchedAt }, CACHE_TTL_MS).catch((e) => logFailure("cache.put", e));
    const m = { ...s.metrics, jsShell: page.jsShell };
    // An empty body is almost always a script-rendered page, so it counts as a JS shell (this list decides if a render fetcher is ever needed).
    if (page.jsShell) return { ...fail(s, "js_shell"), metrics: m };
    if (page.text.trim().length === 0) return { ...fail(s, "empty_page"), metrics: m };
    return { ...s, finalUrl: res.finalUrl, text: page.text, lang: page.lang, fetchedAt, metrics: m };
  });

  const guard = step("injectionCheck", async (s) => (scanForInjection(s.text!).length > 0 ? fail(s, "injection_suspected") : s));

  const extractStep = step("extract", async (s) => {
    const out = await deps.extract({ text: s.text!, lang: s.lang });
    const spent = addUsage(s.metrics, out.usage);
    if (out.kind === "tripwire") return { ...fail(s, "injection_suspected"), metrics: spent };
    if (out.kind !== "ok") return { ...fail(s, "extraction_failed"), metrics: { ...spent, failureCause: out.kind === "error" ? out.cause ?? "error" : out.kind } };
    const verified = verifyQuotes(out.extraction, s.text!);
    const m = { ...spent, invented: verified.invented };
    const allMissing = Object.values(verified.extraction).every((f) => f.status === "missing");
    if (allMissing) return { ...fail(s, "nothing_found"), metrics: m };
    return { ...s, extraction: verified.extraction, metrics: m };
  });

  const merge = step("merge", async (s) => ({
    ...s,
    draft: buildDraft({ projectId: s.projectId, sourceUrl: s.finalUrl ?? s.normalizedUrl!, lang: s.lang, extraction: s.extraction!, fetchedAt: s.fetchedAt! }),
  }));

  const suggest = step("suggestSources", async (s) => {
    const v = (f: { value?: unknown }) => (typeof f.value === "string" ? f.value : undefined);
    const d = s.draft!;
    const out = await deps.suggest({ product: v(d.product), oneLiner: v(d.oneLiner), audience: v(d.audience), problem: v(d.problem) });
    // Suggestions are optional: if they fail the Brief is still returned, without them.
    if (out.kind !== "ok") return { ...s, brief: d, metrics: addUsage({ ...s.metrics, failureCause: out.kind === "error" ? `suggest:${out.cause ?? "error"}` : s.metrics.failureCause }, out.usage) };
    return { ...s, brief: applySuggestions(d, out.suggestions), metrics: addUsage(s.metrics, out.usage) };
  });

  const persist = step("persist", async (s) => {
    for (let attempt = 0; ; attempt++) {
      try {
        return { ...s, brief: await deps.service.appendVersion(s.brief!) };
      } catch (e) {
        const clash = typeof e === "object" && e !== null && (e as { code?: unknown }).code === "23505"; // two appends raced for the same version
        logFailure("persist", e);
        if (!clash || attempt >= 1) throw e; // a lost Brief is not silent: the run fails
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

  return createWorkflow({ id: "briefFromSite", inputSchema: Input, outputSchema: Result })
    .then(start).then(fetchClean).then(guard).then(extractStep).then(merge).then(suggest).then(persist).then(finish)
    .commit();
}
