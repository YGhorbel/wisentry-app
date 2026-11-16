import { describe, expect, it } from "vitest";
import { RedactSpanText, keepTraceText } from "../src/mastra/redact-spans";

const CANARY = "CANARY-7f3a9 my idea is a subscription box for left-handed guitarists";
const span = () => ({
  traceId: "t1", id: "s1", type: "model_generation", name: "llm",
  input: { messages: [{ role: "user", content: CANARY }] }, output: { text: `You wrote ${CANARY}` },
  attributes: { model: "mistral.mistral-large-3-675b-instruct", provider: "bedrock", usage: { inputTokens: 120, outputTokens: 40, note: CANARY }, prompt: CANARY, finishReason: "stop" },
  metadata: { projectId: "proj-a", runId: "run-1", userNote: CANARY },
  requestContext: { insightRunMeter: { text: CANARY } }, errorInfo: { id: "E1", domain: "USER", category: "x", message: CANARY },
});

describe("trace text redaction", () => {
  it("leaves no readable text anywhere in the exported span, and keeps what a cost or timing view needs", () => {
    const out = new RedactSpanText().process(span() as never);
    expect(JSON.stringify(out)).not.toContain("CANARY");
    expect(JSON.stringify(out)).not.toContain("guitarists");
    const o = out as unknown as Record<string, any>;
    expect(o.input).toEqual({ redacted: true, chars: expect.any(Number) });
    expect(o.output.redacted).toBe(true);
    expect(o.attributes).toEqual({ model: "mistral.mistral-large-3-675b-instruct", provider: "bedrock", usage: { inputTokens: 120, outputTokens: 40 }, finishReason: "stop" });
    expect(o.metadata).toEqual({ projectId: "proj-a", runId: "run-1" });
    expect(o.errorInfo).toEqual({ id: "E1", domain: "USER", category: "x" });
    expect(o.traceId).toBe("t1");
  });
  it("copes with spans that have no fields", () => {
    const out = new RedactSpanText().process({ traceId: "t", id: "s" } as never) as unknown as Record<string, unknown>;
    expect(out.input).toBeUndefined();
  });
  it("text can be kept in development only, never in production", () => {
    expect(keepTraceText({ TRACE_TEXT: "1", DEPLOY_ENV: "development" })).toBe(true);
    expect(keepTraceText({ TRACE_TEXT: "1", DEPLOY_ENV: "production" })).toBe(false);
    expect(keepTraceText({})).toBe(false);
  });
});
