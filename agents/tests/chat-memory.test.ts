import { describe, expect, it } from "vitest";
import { Agent } from "@mastra/core/agent";
import { InMemoryStore } from "@mastra/core/storage";
import { ToolCallFilter } from "@mastra/core/processors";
import { createTool } from "@mastra/core/tools";
import { MockLanguageModelV4 } from "ai/test";
import { z } from "zod";
import { CHAT_THREAD } from "../src/chat/thread";
import { CHAT_HISTORY_MAX_TOKENS, CHAT_MEMORY_OPTIONS, chatMemoryFor, chatMemoryOptions, createChatMemory } from "../src/chat/memory";
import { mockModel } from "./helpers/mock-model";

// Founder chat step 9: the chat thread's own history. Fakes only: InMemoryStore and a mock model, no network.

const WHO = { projectId: "p_mem", userId: "u_owner" };

function agentWith(model: unknown, memory: ReturnType<typeof createChatMemory>, extra: Record<string, unknown> = {}) {
  return new Agent({ id: "chat-test", name: "chat-test", instructions: "Reply briefly.", model: model as never, memory, ...extra });
}

/** Every text the model was shown, joined: system, history and the current turn. */
function promptText(options: Record<string, unknown> | undefined): string {
  return JSON.stringify(options?.prompt ?? []);
}

/** Message texts the model was shown, in order. */
function promptMessages(options: Record<string, unknown> | undefined): Array<{ role: string; text: string }> {
  const prompt = (options?.prompt ?? []) as Array<{ role: string; content: unknown }>;
  return prompt.map((m) => ({ role: m.role, text: typeof m.content === "string" ? m.content : JSON.stringify(m.content) }));
}

describe("chat thread and memory options", () => {
  it("names the thread from the project id", () => {
    expect(CHAT_THREAD("p_1")).toBe("chat_p_1");
  });

  it("pins a conservative token budget and token-only history", () => {
    expect(CHAT_HISTORY_MAX_TOKENS).toBe(3000);
    expect(CHAT_MEMORY_OPTIONS).toEqual({
      messageHistory: { maxTokens: 3000 },
      semanticRecall: false,
      workingMemory: { enabled: false },
      generateTitle: false,
    });
    for (const key of ["lastMessages", "readOnly", "observationalMemory"]) expect(CHAT_MEMORY_OPTIONS).not.toHaveProperty(key);
  });

  it("takes the budget as a bounded config value", () => {
    expect(chatMemoryOptions(1200).messageHistory).toEqual({ maxTokens: 1200 });
    expect(chatMemoryOptions().messageHistory).toEqual({ maxTokens: CHAT_HISTORY_MAX_TOKENS });
    for (const bad of [0, 100, 3000.5, 100_000, Number.NaN]) expect(() => chatMemoryOptions(bad)).toThrow();
  });

  it("takes thread and resource from the trusted ids only", () => {
    expect(chatMemoryFor(WHO)).toEqual({ thread: "chat_p_mem", resource: "u_owner" });
    expect(() => chatMemoryFor({ projectId: "", userId: "u" })).toThrow();
    expect(() => chatMemoryFor({ projectId: "p", userId: "" })).toThrow();
    expect(() => chatMemoryFor({ projectId: "p x", userId: "u" })).toThrow();
    expect(() => chatMemoryFor({ projectId: "p", userId: "u", extra: 1 } as never)).toThrow();
  });
});

describe("chat memory on a fake store", () => {
  it("carries the first turn into the second model call (AC1)", async () => {
    const store = new InMemoryStore();
    const memory = createChatMemory(store);
    const { model, state } = mockModel("ok-reply");
    const agent = agentWith(model, memory);
    await agent.generate("first-turn-marker-alpha", { memory: chatMemoryFor(WHO) });
    expect(promptText(state.lastOptions)).not.toContain("second-turn");
    await agent.generate("second-turn-marker-beta", { memory: chatMemoryFor(WHO) });
    const shown = promptText(state.lastOptions);
    expect(shown).toContain("first-turn-marker-alpha");
    expect(shown).toContain("ok-reply");
    expect(shown).toContain("second-turn-marker-beta");
    await memory.settled();
  });

  it("refuses the thread for another resource and stores nothing (AC2)", async () => {
    const store = new InMemoryStore();
    const memory = createChatMemory(store);
    const { model } = mockModel("ok-reply");
    const agent = agentWith(model, memory);
    await agent.generate("owner-turn", { memory: chatMemoryFor(WHO) });
    await memory.settled();
    const before = await memory.recall({ threadId: CHAT_THREAD(WHO.projectId), resourceId: WHO.userId });
    await expect(agent.generate("intruder-turn", { memory: chatMemoryFor({ ...WHO, userId: "u_other" }) })).rejects.toThrow();
    await memory.settled();
    const after = await memory.recall({ threadId: CHAT_THREAD(WHO.projectId), resourceId: WHO.userId });
    expect(after.messages.length).toBe(before.messages.length);
    expect(JSON.stringify(after.messages)).not.toContain("intruder-turn");
    const thread = await memory.getThreadById({ threadId: CHAT_THREAD(WHO.projectId) });
    expect(thread?.resourceId).toBe(WHO.userId);
  });

  it("keeps the model input inside the budget while storage keeps all 20 turns (AC3)", async () => {
    const store = new InMemoryStore();
    const memory = createChatMemory(store);
    // Plain English words: Mastra's estimator and real tokenizers both give about 4 characters a token here.
    const WORDS = "the plan for this week is to check which channel brings more people to the page and what they say after".split(" ");
    const filler = (n: number) => Array.from({ length: 90 }, (_, i) => WORDS[(i + n) % WORDS.length]).join(" ");
    const { model, state } = mockModel(() => `reply ${filler(7)}`);
    const agent = agentWith(model, memory);
    for (let t = 1; t <= 20; t++) {
      await agent.generate(`turn-${String(t).padStart(2, "0")} ${filler(t)}`, { memory: chatMemoryFor(WHO) });
    }
    await memory.settled();
    const shown = promptMessages(state.lastOptions);
    const text = ((state.lastOptions?.prompt ?? []) as Array<{ content: unknown }>)
      .map((m) => (typeof m.content === "string" ? m.content : (m.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("")))
      .join("\n");
    expect(text).toContain("turn-20");
    expect(text).not.toContain("turn-01 ");
    expect(shown.length).toBeLessThan(41); // 20 turns of history plus the system prompt would be 41
    expect(text.length / 4).toBeLessThanOrEqual(CHAT_HISTORY_MAX_TOKENS * 1.15);
    const stored = await memory.recall({ threadId: CHAT_THREAD(WHO.projectId), resourceId: WHO.userId, perPage: false } as never);
    const users = stored.messages.filter((m) => m.role === "user");
    expect(users).toHaveLength(20);
    expect(stored.messages.filter((m) => m.role === "assistant")).toHaveLength(20);
  });

  it("makes one model call per turn and no title call, and the title holds no founder text (finding 10)", async () => {
    const store = new InMemoryStore();
    const memory = createChatMemory(store);
    const { model, state } = mockModel("ok-reply");
    const agent = agentWith(model, memory);
    await agent.generate("title-check-one", { memory: chatMemoryFor(WHO) });
    await agent.generate("title-check-two", { memory: chatMemoryFor(WHO) });
    await memory.settled();
    expect(state.calls).toBe(2);
    const thread = await memory.getThreadById({ threadId: CHAT_THREAD(WHO.projectId) });
    // core 1.84 saves the thread from the agent path with an empty title (the plan saw `New Thread <date>` on 1.83's other path).
    expect(thread?.title ?? "").toMatch(/^(New Thread .*)?$/);
    expect(thread?.title ?? "").not.toContain("title-check");
  });

  it("leaves stored tool messages unchanged when ToolCallFilter trims the prompt (test 10)", async () => {
    const store = new InMemoryStore();
    const memory = createChatMemory(store);
    const lookup = createTool({
      id: "lookup_ids",
      description: "Returns ids only.",
      inputSchema: z.strictObject({}),
      outputSchema: z.strictObject({ ids: z.array(z.string()) }),
      toModelOutput: (out: { ids: string[] }) => ({ type: "json", value: { count: out.ids.length } }),
      execute: async () => ({ ids: ["inb_1", "inb_2"] }),
    });
    let call = 0;
    const usage = { inputTokens: { total: 5 }, outputTokens: { total: 3 } };
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        call++;
        if (call === 1) return { content: [{ type: "tool-call", toolCallId: "tc1", toolName: "lookup_ids", input: "{}" }], finishReason: { unified: "tool-calls", raw: "tool_calls" }, usage, warnings: [] };
        return { content: [{ type: "text", text: "done" }], finishReason: { unified: "stop", raw: "stop" }, usage, warnings: [] };
      },
    } as never);
    const agent = agentWith(model, memory, { tools: { lookup_ids: lookup }, inputProcessors: [new ToolCallFilter({ preserveModelOutput: true })] });
    await agent.generate("tool-turn", { memory: chatMemoryFor(WHO), maxSteps: 3 });
    await agent.generate("after-tool-turn", { memory: chatMemoryFor(WHO), maxSteps: 3 });
    await memory.settled();
    const stored = await memory.recall({ threadId: CHAT_THREAD(WHO.projectId), resourceId: WHO.userId, perPage: false } as never);
    const json = JSON.stringify(stored.messages);
    expect(json).toContain("tc1");
    expect(json).toContain("inb_1");
  });
});
