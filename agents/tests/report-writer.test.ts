import { describe, expect, it, vi } from "vitest";
import type { Agent } from "@mastra/core/agent";
import { createBudget, DEFAULT_BUDGET } from "../src/listener/budget";
import { createSectionWriter } from "../src/report/writer";

const agent = (gen: () => unknown) => ({ generate: vi.fn(async () => gen()) }) as unknown as Agent;
const run = (a: Agent) => createSectionWriter(a)({ prompt: "p", budget: createBudget(DEFAULT_BUDGET) });

describe("createSectionWriter", () => {
  it("returns drafts, drops unknown keys and caps the count", async () => {
    const sentences = Array.from({ length: 30 }, () => ({ text: "A sentence.", claimIds: ["clm_aaaaaaaaaaaaaaaaaaaa"], extra: 1 }));
    const r = await run(agent(() => ({ object: { sentences, note: "x" }, usage: { inputTokens: 10, outputTokens: 5 }, steps: [] })));
    expect(r.kind).toBe("ok");
    if (r.kind === "ok") { expect(r.drafts).toHaveLength(12); expect(Object.keys(r.drafts[0])).toEqual(["text", "claimIds"]); expect(r.usage).toEqual({ inputTokens: 10, outputTokens: 5 }); }
  });
  it("maps a thrown call, a fallback, a guard stop and a budget stop to outcomes", async () => {
    expect((await run(agent(() => { throw new Error("x"); }))).kind).toBe("answer_error");
    expect((await run(agent(() => ({ object: { sentences: [] }, usedFallbackValue: true, text: "{bad" })))).kind).toBe("answer_fallback");
    expect((await run(agent(() => ({ tripwire: { metadata: { rule: "x" } } })))).kind).toBe("guard_blocked");
    expect((await run(agent(() => ({ tripwire: { metadata: { rule: "budget" } } })))).kind).toBe("budget");
  });
  it("a malformed answer is a fallback, not a throw", async () => {
    expect((await run(agent(() => ({ object: { sentences: "nope" }, text: "{}" })))).kind).toBe("answer_fallback");
  });
});
