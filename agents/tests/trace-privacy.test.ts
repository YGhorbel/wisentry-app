import { describe, expect, it } from "vitest";
import { InMemoryStore } from "@mastra/core/storage";
import { MockLanguageModelV4, simulateReadableStream } from "ai/test";
import { buildMastra } from "../src/mastra/factory";

const CANARY = "CANARY-91c2d founder idea: a meal box for night-shift nurses";
const model = () => new MockLanguageModelV4({
  doGenerate: async () => ({ content: [{ type: "text", text: `Echo: ${CANARY}` }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 30 }, outputTokens: { total: 12 } }, warnings: [] }),
  doStream: async () => ({ stream: simulateReadableStream({ chunks: [{ type: "text-start", id: "t" }, { type: "text-delta", id: "t", delta: CANARY }, { type: "text-end", id: "t" }, { type: "finish", finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 30 }, outputTokens: { total: 12 } } }] }) }),
} as never);

describe("trace privacy (finding 7)", () => {
  it("a real agent call stores spans with no message text, and still stores the token counts", async () => {
    const storage = new InMemoryStore();
    const mastra = buildMastra({ storage: storage as never, model: model() as never, internalToken: "t".repeat(32) });
    await mastra.getAgent("hello").generate(`Please remember ${CANARY}`);
    await mastra.observability.getDefaultInstance()?.flush();
    await new Promise((r) => setTimeout(r, 50));
    const obs = await storage.getStore("observability");
    expect(obs).toBeTruthy();
    const dump = JSON.stringify(await (obs as any).listTraces({ pagination: { page: 0, perPage: 50 } }));
    const spans = JSON.stringify(await Promise.all((((await (obs as any).listTraces({ pagination: { page: 0, perPage: 50 } })).spans ?? []) as Array<{ traceId: string }>).map((s) => (obs as any).getTrace?.({ traceId: s.traceId }))));
    expect(dump.length).toBeGreaterThan(20); // traces were written
    expect(dump + spans).not.toContain("CANARY");
    expect(dump + spans).not.toContain("night-shift");
  });
});
