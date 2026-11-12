import { Agent } from "@mastra/core/agent";
import type { MastraModelConfig } from "@mastra/core/llm";
import { PIIDetector, PromptInjectionDetector, UnicodeNormalizer } from "@mastra/core/processors";
import { resolveModel } from "../bedrock-model";
import { InferSchema, UnderstandSchema, type Inferred, type Understood } from "./schema";
import { INFER_INSTRUCTIONS, RESPOND_INSTRUCTIONS, UNDERSTAND_INSTRUCTIONS } from "./prompts";
import { logFailure } from "../brief/log";

// Cheap hosted models spend hidden reasoning tokens inside this budget; too small a cap gives an empty reply.
const settings = (maxOutputTokens: number) => ({ maxSteps: 1, modelSettings: { temperature: 0.2, maxOutputTokens, timeout: { totalMs: 45_000, firstChunkMs: 30_000 } } });

/**
 * No tools anywhere in onboarding. `guarded` adds the model-based detectors; they inspect only the last (founder) message,
 * because the Brief context travels in the system message. Fail closed: a detector that cannot run stops the turn.
 */
export function createUnderstandAgent(model: MastraModelConfig, opts: { guarded?: { detectorModel: MastraModelConfig } } = {}) {
  const g = opts.guarded;
  return new Agent({
    id: g ? "onboarding-understand-guarded" : "onboarding-understand",
    name: g ? "Onboarding understand (guarded)" : "Onboarding understand",
    description: "Classifies one founder message and extracts what it states into a Brief patch.",
    instructions: UNDERSTAND_INSTRUCTIONS,
    model: resolveModel(model),
    ...(g ? { inputProcessors: [
      new UnicodeNormalizer({ stripControlChars: true, collapseWhitespace: true }),
      new PromptInjectionDetector({ model: resolveModel(g.detectorModel), threshold: 0.7, strategy: "block", errorStrategy: "strict", lastMessageOnly: true, detectionTypes: ["injection", "jailbreak", "system-override"], structuredOutputOptions: { jsonPromptInjection: true } as never }),
      new PIIDetector({ model: resolveModel(g.detectorModel), threshold: 0.6, strategy: "redact", redactionMethod: "placeholder", errorStrategy: "strict", lastMessageOnly: true, detectionTypes: ["email", "phone", "credit-card", "ssn", "address"], structuredOutputOptions: { jsonPromptInjection: true } as never }),
    ] } : {}),
    defaultOptions: settings(900),
  });
}

export const createRespondAgent = (model: MastraModelConfig) =>
  new Agent({ id: "onboarding-respond", name: "Onboarding respond", description: "Words the Guide's next message. Plain text, no tools.", instructions: RESPOND_INSTRUCTIONS, model: resolveModel(model), defaultOptions: settings(500) });

export const createInferAgent = (model: MastraModelConfig) =>
  new Agent({ id: "onboarding-infer", name: "Onboarding infer", description: "Fills missing Brief fields as labelled guesses, at finalize only.", instructions: INFER_INSTRUCTIONS, model: resolveModel(model), defaultOptions: settings(1200) });

export type Usage = { inputTokens: number; outputTokens: number };
const num = (x: unknown) => (typeof x === "number" ? x : typeof (x as { total?: unknown } | undefined)?.total === "number" ? (x as { total: number }).total : 0);
const usageOf = (u: unknown): Usage => { const x = u as { inputTokens?: unknown; outputTokens?: unknown } | undefined; return { inputTokens: num(x?.inputTokens), outputTokens: num(x?.outputTokens) }; };
/** Ollama Cloud streams report no usage, so streamed replies are estimated at 4 characters a token (a lower bound: hidden reasoning is not counted). */
export const estimateTokens = (s: string) => Math.ceil(s.length / 4);

export type UnderstandOutcome = { kind: "ok"; value: Understood; usage: Usage } | { kind: "tripwire"; usage: Usage } | { kind: "error"; cause: string; usage: Usage };

export function makeUnderstand(agent: Agent) {
  return async (input: { message: string; context: string }): Promise<UnderstandOutcome> => {
    try {
      const res = await agent.generate(input.message, { system: input.context, structuredOutput: { schema: UnderstandSchema, jsonPromptInjection: true, errorStrategy: "fallback", fallbackValue: { intent: "answer" } } });
      const usage = usageOf(res.usage);
      if (res.tripwire) return /detection failed/i.test(res.tripwire.reason ?? "") ? { kind: "error", cause: "detector_unavailable", usage } : { kind: "tripwire", usage };
      const parsed = UnderstandSchema.safeParse(res.object);
      return parsed.success ? { kind: "ok", value: parsed.data, usage } : { kind: "error", cause: "bad_shape", usage };
    } catch (e) {
      return { kind: "error", cause: logFailure("understand", e), usage: { inputTokens: 0, outputTokens: 0 } };
    }
  };
}

export type InferOutcome = { kind: "ok"; value: Inferred; usage: Usage } | { kind: "error"; cause: string; usage: Usage };

export function makeInfer(agent: Agent) {
  return async (input: { context: string }): Promise<InferOutcome> => {
    try {
      const res = await agent.generate("Fill the missing fields.", { system: input.context, structuredOutput: { schema: InferSchema, jsonPromptInjection: true, errorStrategy: "fallback", fallbackValue: { fields: [] } } });
      const parsed = InferSchema.safeParse(res.object);
      return parsed.success ? { kind: "ok", value: parsed.data, usage: usageOf(res.usage) } : { kind: "error", cause: "bad_shape", usage: usageOf(res.usage) };
    } catch (e) {
      return { kind: "error", cause: logFailure("infer", e), usage: { inputTokens: 0, outputTokens: 0 } };
    }
  };
}

/** Streams the Guide's words. `text` resolves to the whole reply, `usage` to token counts, after the stream ends. */
export type RespondHandle = { textStream: AsyncIterable<string>; text: Promise<string>; usage: Promise<Usage>; fullStream: ReadableStream<unknown> };
export function makeRespond(agent: Agent) {
  return async (input: { message: string; context: string; signal?: AbortSignal }): Promise<RespondHandle> => {
    const out = await agent.stream(input.message, { system: input.context, ...(input.signal ? { abortSignal: input.signal } : {}) });
    const promptChars = input.context.length + input.message.length;
    return {
      textStream: out.textStream as unknown as AsyncIterable<string>, fullStream: out.fullStream as ReadableStream<unknown>, text: out.text,
      usage: Promise.all([out.usage, out.text]).then(([u, t]) => { const x = usageOf(u); return x.inputTokens + x.outputTokens > 0 ? x : { inputTokens: estimateTokens(promptChars ? "x".repeat(promptChars + RESPOND_INSTRUCTIONS.length) : ""), outputTokens: estimateTokens(t) }; }),
    };
  };
}
