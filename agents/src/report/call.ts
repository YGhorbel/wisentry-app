import type { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import type { z } from "zod";
import { diagnoseUnparsed } from "../brief/diagnose";
import { logFailure } from "../brief/log";
import { RUN_METER_KEY, newMeter, settleSteps } from "../insights/budget-guard";
import type { Budget } from "../listener/budget";

/** One guarded, structured, no-tool model call that never throws. Failure shape (field paths, codes) is logged, never values. */
export type Usage = { inputTokens: number; outputTokens: number };
export type CallOutcome<T> = { kind: "ok"; value: T; usage: Usage } | { kind: "guard_blocked" | "answer_fallback" | "answer_error" | "budget"; usage: Usage };

export async function callStructured<T>(agent: Agent, step: string, prompt: string, schema: z.ZodType<T>, fallback: T, budget: Budget, signal?: AbortSignal): Promise<CallOutcome<T>> {
  const none = { inputTokens: 0, outputTokens: 0 };
  const meter = newMeter(budget);
  const requestContext = new RequestContext();
  requestContext.set(RUN_METER_KEY, meter);
  let res: Awaited<ReturnType<Agent["generate"]>>;
  try {
    res = await agent.generate(prompt, { requestContext, ...(signal ? { abortSignal: signal } : {}), structuredOutput: { schema, jsonPromptInjection: true, errorStrategy: "fallback", fallbackValue: fallback } });
  } catch (e) {
    logFailure(step, e);
    if (meter.lastEstimate.inputTokens > 0) budget.spend("model", meter.lastEstimate);
    return { kind: "answer_error", usage: none };
  }
  const u = res.usage as { inputTokens?: number; outputTokens?: number } | undefined;
  const steps = (res.steps ?? []) as Array<{ usage?: { inputTokens?: number; outputTokens?: number } }>;
  if (steps.length === 0 && meter.counted === 0 && (u?.inputTokens || u?.outputTokens)) budget.spend("model", { inputTokens: u?.inputTokens ?? 0, outputTokens: u?.outputTokens ?? 0 });
  else settleSteps(meter, steps);
  const usage = { inputTokens: u?.inputTokens ?? 0, outputTokens: u?.outputTokens ?? 0 };
  if (res.tripwire) return { kind: (res.tripwire.metadata as { rule?: string } | undefined)?.rule === "budget" ? "budget" : "guard_blocked", usage };
  const parsed = schema.safeParse(res.object);
  if (res.usedFallbackValue || !parsed.success) {
    console.warn(JSON.stringify({ level: "warn", step: `${step}.fallback`, ...diagnoseUnparsed(String(res.text ?? ""), schema) }));
    return { kind: "answer_fallback", usage };
  }
  return { kind: "ok", value: parsed.data, usage };
}
