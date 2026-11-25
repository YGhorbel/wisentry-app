import type { ToolHooks } from "@mastra/core/tools";
import { z } from "zod";
import { CHAT_MAX_OUTPUT_TOKENS, CHAT_MAX_STEPS } from "./agent";
import { CHAT_HISTORY_MAX_TOKENS } from "./memory";
import { TOOL_DATA_MAX_CHARS } from "./tool-data";
import { chatToolHooks } from "./tool-allowlist";

/**
 * Founder chat step 8b: the per-turn budget. A turn may spend at most `maxSteps` model calls, `maxToolCalls` tool calls and
 * `maxTokens` tokens (input plus output, summed over its model calls). When one runs out the turn stops and ends with the
 * fixed `budget` gap, never an error. The meter is fresh per turn and holds counts only.
 *
 * - Steps: Mastra's own step cap (`maxSteps`, which also bounds the agent's default).
 * - Tool calls: a `beforeToolCall` hook that refuses the call before the tool runs. It runs the chat allowlist hook first, so
 *   the budget can never lift the allowlist (a per-call hook replaces the agent's hook of the same name).
 * - Tokens: a stop condition read after each model call that asked for tools, so the next call is not made. The check is after
 *   the call, so a turn can end up to one model call over the token cap; the step cap bounds that.
 */

export const ChatBudgetSchema = z.strictObject({
  maxSteps: z.number().int().min(1).max(CHAT_MAX_STEPS),
  maxToolCalls: z.number().int().min(0).max(CHAT_MAX_STEPS),
  maxTokens: z.number().int().min(1).max(500_000),
});
export type ChatBudget = z.infer<typeof ChatBudgetSchema>;
export type ChatBudgetLimit = "steps" | "tool_calls" | "tokens";

/**
 * Tokens one model call can need, from caps that already exist: the history budget, one capped tool result and one capped page
 * (about four characters a token each), and the output cap. No new number is invented here.
 */
const STEP_TOKENS = CHAT_HISTORY_MAX_TOKENS + 2 * Math.ceil(TOOL_DATA_MAX_CHARS / 4) + CHAT_MAX_OUTPUT_TOKENS;

/** The default: the agent's step cap, one step kept for the answer, and the step token ceiling times the step cap. */
export const DEFAULT_CHAT_BUDGET: ChatBudget = {
  maxSteps: CHAT_MAX_STEPS,
  maxToolCalls: CHAT_MAX_STEPS - 1,
  maxTokens: CHAT_MAX_STEPS * STEP_TOKENS,
};

/** The output a refused tool call returns in place of running: fixed, no text from the turn. */
export const BUDGET_TOOL_OUTPUT = { error: "budget_exhausted" } as const;

type Usage = { totalTokens?: number; inputTokens?: number; outputTokens?: number };
type StepLike = { usage?: Usage };
type ResultLike = { finishReason?: string; steps?: readonly unknown[] };

const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);
const stepTokens = (u: Usage | undefined) => (u ? n(u.totalTokens) || n(u.inputTokens) + n(u.outputTokens) : 0);

export type ChatBudgetMeter = {
  maxSteps: number;
  stopWhen: (o: { steps: readonly StepLike[] }) => boolean;
  hooks: ToolHooks;
  /** The limit that ended the turn, if any, given the generate result. */
  exhausted: (res: ResultLike) => ChatBudgetLimit | null;
};

/** A fresh meter for one turn. Throws on a budget outside its bounds. */
export function createChatBudgetMeter(budget: ChatBudget): ChatBudgetMeter {
  const b = ChatBudgetSchema.parse(budget);
  let toolCalls = 0;
  let hit: ChatBudgetLimit | null = null;
  const allow = chatToolHooks.beforeToolCall;

  return {
    maxSteps: b.maxSteps,
    stopWhen: ({ steps }) => {
      const spent = steps.reduce((sum, s) => sum + stepTokens(s.usage), 0);
      if (spent >= b.maxTokens) hit ??= "tokens";
      return hit !== null;
    },
    hooks: {
      beforeToolCall: async (ctx) => {
        const refused = await allow?.(ctx);
        if (refused) return refused;
        if (hit !== null || toolCalls >= b.maxToolCalls) {
          hit ??= "tool_calls";
          return { proceed: false, output: BUDGET_TOOL_OUTPUT };
        }
        toolCalls++;
        return undefined;
      },
    },
    exhausted: (res) => {
      if (hit !== null) return hit;
      // The step cap stopped a turn whose last model call still asked for tools: no answer was written.
      if (res.finishReason === "tool-calls" && (res.steps?.length ?? 0) >= b.maxSteps) return "steps";
      return null;
    },
  };
}
