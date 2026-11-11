import { MockLanguageModelV4, simulateReadableStream } from "ai/test";

/** A fake model that answers with fixed text (or throws) and counts calls. No network. */
export function mockModel(reply: string | (() => string) | Error) {
  const state: { calls: number; lastOptions?: Record<string, unknown> } = { calls: 0 };
  const text = () => {
    state.calls++;
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? reply() : reply;
  };
  const usage = { inputTokens: { total: 11 }, outputTokens: { total: 7 } };
  const finish = { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage };
  const model = new MockLanguageModelV4({
    doGenerate: async (o: Record<string, unknown>) => (state.lastOptions = o, { content: [{ type: "text", text: text() }], finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [] }),
    doStream: async () => ({
      stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: text() }, { type: "text-end", id: "t" }, finish] }),
    }),
  } as never);
  return { model: model as never, state };
}
