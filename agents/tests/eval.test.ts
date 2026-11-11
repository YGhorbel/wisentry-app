import { describe, expect, it } from "vitest";
import { runEvals } from "@mastra/core/evals";
import { InMemoryStore } from "@mastra/core/storage";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { buildMastra } from "../src/mastra/factory";

function mockModel(text: string) {
  return new MockLanguageModelV4({
    doGenerate: async () => ({
      content: [{ type: "text", text }],
      finishReason: { unified: "stop", raw: "stop" },
      usage: { inputTokens: { total: 3 }, outputTokens: { total: 4 } },
      warnings: [],
    }),
    doStream: async () => ({
      stream: simulateReadableStream({
        chunks: [
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: text },
          { type: "text-end", id: "t" },
          { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 3 }, outputTokens: { total: 4 } } },
        ],
      }),
    }),
  } as never);
}

const token = "t".repeat(32);

describe("hello agent eval (mock model, no network)", () => {
  it("passes the deterministic gate", async () => {
    const mastra = buildMastra({ storage: new InMemoryStore() as never, model: mockModel("Hello from the test agent.") as never, internalToken: token });
    const result = await runEvals({
      target: mastra.getAgent("hello"),
      data: [{ input: "Say hi" }, { input: "Say hi again" }],
      scorers: [],
      gates: [mastra.getScorer("answer-shape")],
      concurrency: 1,
    });
    expect(result.summary.totalItems).toBe(2);
    expect(result.verdict).toBe("passed");
  });
  it("fails on an empty answer", async () => {
    const mastra = buildMastra({ storage: new InMemoryStore() as never, model: mockModel(" ") as never, internalToken: token });
    const result = await runEvals({ target: mastra.getAgent("hello"), data: [{ input: "hi" }], scorers: [], gates: [mastra.getScorer("answer-shape")] });
    expect(result.verdict).toBe("failed");
  });
});
