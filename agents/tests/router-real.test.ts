// Founder chat step 6: the router's env wiring. Fakes only: an injected embedder and model, the memory miss store. No network.
import { describe, expect, it, vi } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { routerFromEnv } from "../src/ask-router/real";
import { createMemoryCapabilityMissStore } from "../src/capability/store-memory";
import { withSpace } from "../src/ledger/embed";

const P = "p1";
const NOW = new Date(Date.UTC(2026, 10, 25, 9));
const DAY = { from: "2026-11-25", to: "2026-11-25" };
const SPACE = { model: "test/one-hot", version: "1", dims: 768 as const };

/** Every text lands on the same axis, so every example ties: stage 2 never decides and stage 3 is reached. */
function tieEmbed() {
  let calls = 0;
  const embed = withSpace(async (texts: string[]) => { calls++; return texts.map(() => [1, ...new Array(767).fill(0)]); }, SPACE);
  return { embed, calls: () => calls };
}

function replyModel(text: string) {
  let n = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => { n++; return { content: [{ type: "text", text }], finishReason: { unified: "stop", raw: "stop" }, usage: { inputTokens: { total: 3 }, outputTokens: { total: 4 } }, warnings: [] }; },
  } as never);
  return { model, calls: () => n };
}

describe("routerFromEnv", () => {
  it("free mode with no provider key has no stage 3, and an ask no stage decides is unrouted", async () => {
    const misses = createMemoryCapabilityMissStore();
    const route = routerFromEnv({ env: { MODEL_PROVIDER_MODE: "free" }, embed: null, misses, clock: () => NOW, log: () => {} });
    expect(await route(P, "something vague")).toEqual({ widgetId: "none", stage: 2, outcome: "unrouted" });
    expect(await misses.forProject(P, DAY)).toEqual([]);
  });
  it("embeds the examples once, lazily, and then each ask once", async () => {
    const e = tieEmbed();
    const route = routerFromEnv({ env: {}, embed: e.embed, model: replyModel('{"widgetId":"share"}').model as never, misses: createMemoryCapabilityMissStore(), log: () => {} });
    expect(e.calls()).toBe(0);
    await route(P, "vague one");
    await route(P, "vague two");
    expect(e.calls()).toBe(3);
  });
  it("a none from the model counts one router_none miss for the project", async () => {
    const misses = createMemoryCapabilityMissStore();
    const m = replyModel('{"widgetId":"none"}');
    const route = routerFromEnv({ env: {}, embed: null, model: m.model as never, misses, clock: () => NOW, log: () => {} });
    expect(await route(P, "a joke please")).toEqual({ widgetId: "none", stage: 3, outcome: "none" });
    expect(m.calls()).toBe(1);
    expect(await misses.forProject(P, DAY)).toEqual([{ day: "2026-11-25", widgetGroup: "none", closestWidgetId: "none", reason: "router_none", n: 1 }]);
  });
  it("a failed index build is retried on the next ask", async () => {
    let fail = true;
    const embed = withSpace(async (texts: string[]) => {
      if (fail && texts.length > 1) { fail = false; throw new Error("cold start"); }
      return texts.map(() => [1, ...new Array(767).fill(0)]);
    }, SPACE);
    const spy = vi.fn(async (texts: string[], purpose: "document" | "query") => embed(texts, purpose));
    const route = routerFromEnv({ env: {}, embed: withSpace(spy, SPACE), model: replyModel('{"widgetId":"share"}').model as never, misses: createMemoryCapabilityMissStore(), log: () => {} });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    await route(P, "vague one");
    await route(P, "vague two");
    expect(spy.mock.calls.filter(([t]) => t.length > 1)).toHaveLength(2);
    warn.mockRestore();
  });
});
