import type { AnySpan } from "@mastra/core/observability";

/**
 * P11, finding 7: traces keep the shape of a run (ids, types, timings, token counts, model ids, outcomes) and never its text.
 * Input and output of every span become `{redacted: true, chars}`; attributes are cut down to an allow-list of names and the values to numbers,
 * booleans and short identifier-like strings; metadata keeps only the run's own ids; the request context and error text are dropped
 * (an error keeps its id, domain and category). Runs after SensitiveDataFilter and before the exporter, so nothing readable is stored.
 */
const KEEP_ATTRIBUTES = new Set(["model", "modelId", "provider", "usage", "finishReason", "success", "toolId", "agentId", "workflowId", "stepId", "status", "resultType", "streaming", "attempt", "stepIndex", "totalSteps"]);
const KEEP_METADATA = new Set(["projectId", "runId", "reportId", "step", "rule", "mode", "environment"]);
const TOKEN = /^[A-Za-z0-9_.:/@-]{1,80}$/;

function keepValue(v: unknown, depth = 0): unknown {
  if (typeof v === "number" || typeof v === "boolean") return v;
  if (typeof v === "string") return TOKEN.test(v) ? v : undefined;
  if (depth < 3 && v && typeof v === "object" && !Array.isArray(v)) {
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v)) { const kept = keepValue(x, depth + 1); if (kept !== undefined) out[k] = kept; }
    return out;
  }
  return undefined;
}
const pick = (src: unknown, allow: Set<string>): Record<string, unknown> | undefined => {
  if (!src || typeof src !== "object") return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(src)) if (allow.has(k)) { const kept = keepValue(v); if (kept !== undefined) out[k] = kept; }
  return out;
};
const sizeOf = (v: unknown): number => { try { return v === undefined ? 0 : JSON.stringify(v).length; } catch { return 0; } };
const hide = (v: unknown): unknown => (v === undefined || v === null ? v : { redacted: true, chars: sizeOf(v) });

export class RedactSpanText {
  readonly name = "redact-span-text";
  process(span: AnySpan): AnySpan {
    const s = span as unknown as Record<string, unknown>;
    s.input = hide(s.input);
    s.output = hide(s.output);
    s.attributes = pick(s.attributes, KEEP_ATTRIBUTES);
    s.metadata = pick(s.metadata, KEEP_METADATA);
    s.requestContext = undefined;
    s.stopReasonContext = undefined;
    const e = s.errorInfo as Record<string, unknown> | undefined;
    if (e && typeof e === "object") s.errorInfo = pick(e, new Set(["id", "domain", "category"]));
    return span;
  }
  async shutdown(): Promise<void> {}
}

/** Development may keep text to debug with synthetic data (TRACE_TEXT=1). Never in production. */
export const keepTraceText = (env: Record<string, string | undefined> = process.env): boolean => env.TRACE_TEXT === "1" && env.DEPLOY_ENV !== "production";
