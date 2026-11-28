import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import { TurnInputSchema } from "./schema";
import { completeTurn, prepareTurn, PreparedSchema, type Ctx, type Emit, type TurnDeps } from "./turn";

const CtxSchema = z.object({ userId: z.string(), projectId: z.string() });
const Input = z.object({ ctx: CtxSchema, input: TurnInputSchema });
const Mid = z.object({ ctx: CtxSchema, prepared: PreparedSchema });
const Out = z.object({ reply: z.string(), finalized: z.boolean() });

type Writer = { write(chunk: unknown): Promise<void>; custom(chunk: unknown): Promise<void> };

/**
 * Where a step writes. Data parts go out as custom `data-*` chunks; the model's reply is piped from the agent stream into the
 * step writer (so it reaches the browser as ordinary text parts). Fixed template text is written as the same chunk shape.
 * Chosen by the brick 3 spike: same time to first text as a plain route, and per-step traces for free (04-build-order.md section 9).
 */
function writerEmit(w: Writer, signal?: AbortSignal): Emit {
  return {
    signal,
    text: async (d) => { await w.write({ type: "text-delta", runId: "onboarding", from: "AGENT", payload: { id: "reply", text: d } }); },
    data: async (type, data, o) => { await w.custom({ type, data, ...(o?.transient ? { transient: true } : {}) }); },
    pipe: w as unknown as WritableStream<unknown>,
  };
}

/** `onboardingTurn`: prepare (guards, site read, understand, apply, plan) then complete (reply, finalize, save). */
export function createOnboardingTurnWorkflow(deps: TurnDeps, rec?: RunRecordDeps) {
  const prepare = createStep({
    id: "prepare", inputSchema: Input, outputSchema: Mid,
    execute: async ({ inputData, writer, abortSignal, runId }) => ({ ctx: inputData.ctx, prepared: PreparedSchema.parse(await prepareTurn(deps, { ...(inputData.ctx as Ctx), wfRunId: runId }, inputData.input, writerEmit(writer as unknown as Writer, abortSignal))) }),
  });
  const complete = createStep({
    id: "complete", inputSchema: Mid, outputSchema: Out,
    execute: async ({ inputData, writer, abortSignal, runId }) => {
      const r = await completeTurn(deps, { ...(inputData.ctx as Ctx), wfRunId: runId }, inputData.prepared, writerEmit(writer as unknown as Writer, abortSignal));
      return { reply: r.reply, finalized: r.finalized };
    },
  });
  return createWorkflow({ id: "onboardingTurn", inputSchema: Input, outputSchema: Out, options: runRecordOptions(rec, { runKind: "onboarding_turn", trigger: "founder" }) }).then(prepare).then(complete).commit();
}
export type OnboardingTurnWorkflow = ReturnType<typeof createOnboardingTurnWorkflow>;
