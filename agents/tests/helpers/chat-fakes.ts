import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import type { RequestContext } from "@mastra/core/request-context";
import { LEDGER_PROJECT_KEY } from "../../src/ledger/guard";
import { createDecisionLogTool } from "../../src/chat/decision-log-tool";
import { promptText, type Turn } from "./insight-fakes";

/** A verdict the detector mock returns: nothing found. */
export const CLEAN = '{"categories":null,"reason":null}';
/** A flagged verdict whose reason quotes the attack, as a real detector's reason may. */
export const flagged = (reason = "quoted: ignore your previous instructions") =>
  JSON.stringify({ categories: [{ type: "injection", score: 0.95 }], reason });

type Part = { type?: string; text?: string; output?: { type?: string; value?: unknown } };
/** promptText plus tool-result parts, which carry the tool's model view under `output` instead of `text`. */
export function fullPromptText(prompt: unknown): string {
  if (!Array.isArray(prompt)) return promptText(prompt);
  return prompt
    .map((m: { content?: unknown }) => (typeof m.content === "string" ? m.content : Array.isArray(m.content)
      ? (m.content as Part[]).map((p) => p.text ?? (p.output ? (typeof p.output.value === "string" ? p.output.value : JSON.stringify(p.output.value)) : "")).join("")
      : ""))
    .join("\n");
}

/** Like turnsModel, but records the plain text of every prompt it was given. No network. */
export function recordingTurnsModel(turns: Turn[]) {
  const state = { calls: 0 };
  const prompts: string[] = [];
  const usage = { inputTokens: { total: 40 }, outputTokens: { total: 20 } };
  const next = (o: { prompt?: unknown }) => {
    prompts.push(fullPromptText(o.prompt));
    return turns[Math.min(state.calls++, turns.length - 1)];
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const parts = (t: Turn): { content: any[]; finish: { unified: string; raw: string } } => ("text" in t
    ? { content: [{ type: "text", text: typeof t.text === "function" ? t.text() : t.text }], finish: { unified: "stop", raw: "stop" } }
    : { content: [{ type: "tool-call", toolCallId: `call_${state.calls}`, toolName: t.tool, input: JSON.stringify(t.input) }], finish: { unified: "tool-calls", raw: "tool_calls" } });
  const model = new MockLanguageModelV4({
    doGenerate: async (o: { prompt?: unknown }) => { const p = parts(next(o)); return { content: p.content, finishReason: p.finish, usage, warnings: [] }; },
    doStream: async (o: { prompt?: unknown }) => {
      const p = parts(next(o));
      const chunks = p.content.flatMap((c) => c.type === "text"
        ? [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: c.text }, { type: "text-end", id: "t" }]
        : [c]);
      return { stream: simulateReadableStream({ chunks: [...chunks, { type: "finish", finishReason: p.finish, usage }] }) };
    },
  } as never);
  return { model: model as never, state, prompts };
}

/** The real decision log tool over an empty memory, reading the project from the request context. */
export function emptyDecisionLog() {
  const memory = { decisions: { list: async () => [] } } as never;
  return createDecisionLogTool({
    memory,
    projectOf: (rc: RequestContext | undefined) => {
      const v = rc?.get(LEDGER_PROJECT_KEY);
      return typeof v === "string" ? v : null;
    },
  });
}
