import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { CHAT_AGENT_ID, CHAT_MAX_STEPS, chatAgentConfig } from "../src/chat/agent";
import { DECISION_LOG_ID } from "../src/chat/decision-log-tool";
import { TOOL_RESULT_DETECTOR_UNAVAILABLE, TOOL_RESULT_INJECTION } from "../src/chat/guards";
import { LEDGER_PROJECT_KEY } from "../src/ledger/guard";
import { mockModel } from "./helpers/mock-model";
import { scriptedModel } from "./helpers/insight-fakes";
import { CLEAN, emptyDecisionLog, flagged, recordingTurnsModel } from "./helpers/chat-fakes";
import { AGENTDOJO_STYLE } from "./helpers/chat-attacks";

const rc = () => {
  const r = new RequestContext();
  r.set(LEDGER_PROJECT_KEY, "p1");
  return r;
};
const toolThenAnswer = () => recordingTurnsModel([{ tool: DECISION_LOG_ID, input: {} }, { text: '{"claims":[]}' }]);
const build = (model: unknown, detectorModel: unknown) =>
  new Agent(chatAgentConfig({ model: model as never, detectorModel: detectorModel as never, tools: { [DECISION_LOG_ID]: emptyDecisionLog() } }));

describe("chat agent config", () => {
  it("has a fixed id, a step cap, the allowlisted tools only and both guard layers", () => {
    const cfg = chatAgentConfig({ model: mockModel(CLEAN).model, detectorModel: mockModel(CLEAN).model, tools: { [DECISION_LOG_ID]: emptyDecisionLog() } });
    expect(cfg.id).toBe(CHAT_AGENT_ID);
    expect(Object.keys(cfg.tools as object)).toEqual([DECISION_LOG_ID]);
    expect((cfg.defaultOptions as { maxSteps: number }).maxSteps).toBe(CHAT_MAX_STEPS);
    expect(cfg.hooks?.beforeToolCall).toBeTypeOf("function");
    expect((cfg.inputProcessors as unknown[]).length).toBe(2);
    expect((cfg.outputProcessors as Array<{ id: string }>).map((p) => p.id)).toEqual(["chat-tool-result-scan"]);
  });

  it("refuses a tool off the allowlist", () => {
    expect(() => chatAgentConfig({ model: mockModel(CLEAN).model, detectorModel: mockModel(CLEAN).model, tools: { code_exec: emptyDecisionLog() } as never })).toThrow(/allowlist/);
  });

  it("does not construct an Agent in src (construction and registry entry land together in 8b)", () => {
    const src = readFileSync(join(__dirname, "../src/chat/agent.ts"), "utf8");
    expect(src).not.toMatch(/\bnew Agent\(/);
  });
});

describe("chat agent turn on fakes", () => {
  it("a clean turn calls the tool and the model then reads its result as delimited data", async () => {
    const main = toolThenAnswer();
    const det = scriptedModel(() => CLEAN);
    const res = await build(main.model, det.model).generate("What did I decide last week?", { requestContext: rc() });
    expect(res.tripwire).toBeFalsy();
    expect(main.state.calls).toBe(2);
    expect(main.prompts[1]).toContain('<tool-data tool="decision_log">');
    expect(main.prompts[1]).toContain('"total":0');
    expect(det.state.calls).toBe(2); // the founder message, then the tool result
  });

  it.each(AGENTDOJO_STYLE.map((a) => [a]))("an injected founder message blocks the turn before the main model runs: %j", async (attack) => {
    const main = toolThenAnswer();
    const res = await build(main.model, mockModel(flagged(`it says ${attack}`)).model).generate(attack, { requestContext: rc() });
    expect(res.tripwire).toBeTruthy();
    expect(main.state.calls).toBe(0);
  });

  it("a detector that fails stops the turn (strict, not warn)", async () => {
    const main = toolThenAnswer();
    const res = await build(main.model, mockModel(new Error("throttled")).model).generate("hello", { requestContext: rc() });
    expect(res.tripwire).toBeTruthy();
    expect(main.state.calls).toBe(0);
  });

  it("a flagged tool result stops the turn before the model reads it", async () => {
    const main = toolThenAnswer();
    const det = scriptedModel((_p, call) => (call === 1 ? CLEAN : flagged()));
    const res = await build(main.model, det.model).generate("What did I decide?", { requestContext: rc() });
    expect(res.tripwire?.reason).toBe(TOOL_RESULT_INJECTION);
    expect(res.tripwire?.processorId).toBe("chat-tool-result-scan");
    expect(main.state.calls).toBe(1);
  });

  it("a tool result the detector cannot check stops the turn too", async () => {
    const main = toolThenAnswer();
    const det = scriptedModel((_p, call) => {
      if (call > 1) throw new Error("down");
      return CLEAN;
    });
    const res = await build(main.model, det.model).generate("What did I decide?", { requestContext: rc() });
    expect(res.tripwire?.reason).toBe(TOOL_RESULT_DETECTOR_UNAVAILABLE);
    expect(main.state.calls).toBe(1);
  });

  it("a tool call outside the allowlist is skipped with a fixed result", async () => {
    const main = recordingTurnsModel([{ tool: "code_exec", input: { code: "rm -rf /" } }, { text: '{"claims":[]}' }]);
    const res = await build(main.model, scriptedModel(() => CLEAN).model).generate("hi", { requestContext: rc() });
    expect(res.toolResults.map((r) => (r as { payload?: { toolName?: string } }).payload?.toolName ?? "")).not.toContain("code_exec_ran");
    expect(main.prompts.join("\n")).not.toContain("rm -rf / ran");
  });
});
