import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Agent } from "@mastra/core/agent";
import { chatAgentConfig, CHAT_MAX_STEPS } from "../src/chat/agent";
import { ChatBudgetSchema, createChatBudgetMeter, DEFAULT_CHAT_BUDGET } from "../src/chat/budget";
import { DECISION_LOG_ID } from "../src/chat/decision-log-tool";
import { createPageScan } from "../src/chat/guards";
import { runChatTurn, type ChatTurnDeps } from "../src/chat/turn";
import { memoryLedgerStore } from "../src/ledger/store";
import { scriptedJudge, scriptedModel, type Turn } from "./helpers/insight-fakes";
import { CLEAN, emptyDecisionLog, recordingTurnsModel } from "./helpers/chat-fakes";

const NOW = () => new Date("2026-11-20T00:00:00Z");
const SECRET = "founder-secret-idea-zebra-tiles";
const INPUT = { projectId: "p1", runId: "run_1", message: `What did we decide about ${SECRET}?` };
const TOOL: Turn = { tool: DECISION_LOG_ID, input: {} };
const ANSWER: Turn = { text: '{"claims":[]}' };

let logs: string[] = [];
beforeEach(() => {
  logs = [];
  for (const m of ["log", "info", "warn", "error", "debug"] as const) {
    vi.spyOn(console, m).mockImplementation((...a: unknown[]) => void logs.push(a.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join(" ")));
  }
});
afterEach(() => vi.restoreAllMocks());

/** A real chat agent on a recording mock model playing `turns` (40 input + 20 output tokens a call), with a budget. */
function deps(turns: Turn[], budget?: ChatTurnDeps["budget"]) {
  const main = recordingTurnsModel(turns);
  const detectorModel = scriptedModel(() => CLEAN).model as never;
  let toolRuns = 0;
  const log = emptyDecisionLog();
  const run = log.execute!.bind(log);
  log.execute = (async (i: never, c: never) => {
    toolRuns++;
    return run(i, c);
  }) as typeof log.execute;
  const agent = new Agent(chatAgentConfig({ model: main.model, detectorModel, tools: { [DECISION_LOG_ID]: log } }));
  const d: ChatTurnDeps = {
    agent,
    pageScan: createPageScan({ detectorModel }),
    verify: { store: memoryLedgerStore(), judge: scriptedJudge(), now: NOW },
    ...(budget ? { budget } : {}),
  };
  return { deps: d, main, toolRuns: () => toolRuns };
}

describe("chat budget defaults", () => {
  it("builds on the agent's own step cap and is a valid budget", () => {
    expect(DEFAULT_CHAT_BUDGET.maxSteps).toBe(CHAT_MAX_STEPS);
    expect(DEFAULT_CHAT_BUDGET.maxToolCalls).toBe(CHAT_MAX_STEPS - 1);
    expect(ChatBudgetSchema.parse(DEFAULT_CHAT_BUDGET)).toEqual(DEFAULT_CHAT_BUDGET);
  });

  it.each([
    [{ maxSteps: 0, maxToolCalls: 1, maxTokens: 100 }],
    [{ maxSteps: CHAT_MAX_STEPS + 1, maxToolCalls: 1, maxTokens: 100 }],
    [{ maxSteps: 2, maxToolCalls: -1, maxTokens: 100 }],
    [{ maxSteps: 2, maxToolCalls: 1, maxTokens: 0 }],
    [{ maxSteps: 2, maxToolCalls: 1, maxTokens: 100, extra: 1 }],
  ])("refuses a budget outside its bounds: %j", (b) => {
    expect(() => createChatBudgetMeter(b as never)).toThrow();
  });
});

describe("runChatTurn: per-turn budget", () => {
  it("a turn inside its budget answers as before", async () => {
    const r = deps([TOOL, ANSWER]);
    expect(await runChatTurn(INPUT, r.deps)).toEqual({ kind: "answer", claims: [], gaps: [] });
    expect(r.main.state.calls).toBe(2);
    expect(r.toolRuns()).toBe(1);
  });

  it("running out of model steps ends the turn with the budget gap, not an error", async () => {
    const r = deps([TOOL, TOOL, TOOL, ANSWER], { maxSteps: 2, maxToolCalls: 3, maxTokens: 10_000 });
    expect(await runChatTurn(INPUT, r.deps)).toEqual({ kind: "no_answer", reason: "budget", limit: "steps" });
    expect(r.main.state.calls).toBe(2);
  });

  it("running out of tool calls stops before the extra tool runs and before another model call", async () => {
    const r = deps([TOOL, TOOL, ANSWER], { maxSteps: 4, maxToolCalls: 1, maxTokens: 10_000 });
    expect(await runChatTurn(INPUT, r.deps)).toEqual({ kind: "no_answer", reason: "budget", limit: "tool_calls" });
    expect(r.toolRuns()).toBe(1);
    expect(r.main.state.calls).toBe(2);
  });

  it("no tool calls at all: the first tool call is refused and the turn ends", async () => {
    const r = deps([TOOL, ANSWER], { maxSteps: 4, maxToolCalls: 0, maxTokens: 10_000 });
    expect(await runChatTurn(INPUT, r.deps)).toEqual({ kind: "no_answer", reason: "budget", limit: "tool_calls" });
    expect(r.toolRuns()).toBe(0);
    expect(r.main.state.calls).toBe(1);
  });

  it("running out of tokens stops the next model call", async () => {
    // Each mock call spends 60 tokens: after two calls (120) a 100-token budget is spent.
    const r = deps([TOOL, TOOL, TOOL, ANSWER], { maxSteps: 4, maxToolCalls: 3, maxTokens: 100 });
    expect(await runChatTurn(INPUT, r.deps)).toEqual({ kind: "no_answer", reason: "budget", limit: "tokens" });
    expect(r.main.state.calls).toBe(2);
  });

  it("the budget never lifts the tool allowlist", async () => {
    const r = deps([{ tool: "code_exec", input: { code: "rm -rf /" } }, ANSWER], { maxSteps: 4, maxToolCalls: 3, maxTokens: 10_000 });
    const out = await runChatTurn(INPUT, r.deps);
    expect(out.kind).not.toBe("error");
    expect(r.toolRuns()).toBe(0);
  });

  it("each turn gets a fresh meter", async () => {
    const r = deps([TOOL, ANSWER, TOOL, ANSWER], { maxSteps: 4, maxToolCalls: 1, maxTokens: 10_000 });
    expect((await runChatTurn(INPUT, r.deps)).kind).toBe("answer");
    expect((await runChatTurn(INPUT, r.deps)).kind).toBe("answer");
    expect(r.toolRuns()).toBe(2);
  });

  it("an invalid injected budget is an error result before any model call", async () => {
    const r = deps([ANSWER], { maxSteps: 0, maxToolCalls: 0, maxTokens: 0 });
    expect(await runChatTurn(INPUT, r.deps)).toEqual({ kind: "error", step: "generate" });
    expect(r.main.state.calls).toBe(0);
  });

  it("the budget log line names the limit only", async () => {
    const r = deps([TOOL, TOOL, ANSWER], { maxSteps: 4, maxToolCalls: 1, maxTokens: 10_000 });
    await runChatTurn(INPUT, r.deps);
    const line = logs.find((l) => l.includes('"step":"chat.budget"'));
    expect(line).toBeDefined();
    expect(JSON.parse(line!)).toEqual({ level: "warn", step: "chat.budget", limit: "tool_calls" });
    expect(logs.join("\n")).not.toContain(SECRET);
  });
});
