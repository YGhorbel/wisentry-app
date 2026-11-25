import { describe, expect, it } from "vitest";
import { createTool } from "@mastra/core/tools";
import { z } from "zod";
import { CHAT_TOOL_ALLOWLIST, SEND_OUT_OR_EXEC, chatToolHooks, selectChatTools } from "../src/chat/tool-allowlist";
import { DECISION_LOG_ID, createDecisionLogTool } from "../src/chat/decision-log-tool";
import { REQUEST_CAPABILITY_ID, createRequestCapabilityTool } from "../src/chat/request-capability";

const memory = { inbox: { list: async () => [] }, reports: { listFeedback: async () => [] }, briefs: { listVersions: async () => [] } } as never;
const decisionLog = () => createDecisionLogTool({ memory, projectOf: () => "p1" });
const requestCapability = () => createRequestCapabilityTool({ inbox: { open: async () => ({}) as never, list: async () => [] }, clock: () => new Date() });
const fake = (id: string, extra: Record<string, unknown> = {}) =>
  createTool({ id, description: "d", inputSchema: z.strictObject({}), execute: async () => ({}), ...extra } as never);

describe("chat tool allowlist", () => {
  it("lists only the read-only decision log and the approval-gated capability request", () => {
    expect([...CHAT_TOOL_ALLOWLIST]).toEqual([DECISION_LOG_ID, REQUEST_CAPABILITY_ID]);
    for (const id of CHAT_TOOL_ALLOWLIST) expect(id).not.toMatch(SEND_OUT_OR_EXEC);
  });

  it("selects the real tools, keyed by id, each with a delimited model view", async () => {
    const tools = selectChatTools({ [DECISION_LOG_ID]: decisionLog(), [REQUEST_CAPABILITY_ID]: requestCapability() });
    expect(Object.keys(tools).sort()).toEqual([DECISION_LOG_ID, REQUEST_CAPABILITY_ID]);
    const view = (await tools[DECISION_LOG_ID].toModelOutput!({ entries: [] } as never)) as { type: string; value: string };
    expect(view.type).toBe("text");
    expect(view.value).toContain('<tool-data tool="decision_log">');
    expect(tools[REQUEST_CAPABILITY_ID].requireApproval).toBe(true);
  });

  it("accepts a subset", () => {
    expect(Object.keys(selectChatTools({ [DECISION_LOG_ID]: decisionLog() }))).toEqual([DECISION_LOG_ID]);
  });

  it.each(["code_exec", "execute_code", "run_python", "shell", "send_email", "slack_post", "post_webhook", "web_fetch", "linkup_search", "insight-explore"])(
    "refuses %s, which is not on the list",
    (id) => {
      expect(() => selectChatTools({ [id]: fake(id) })).toThrow(/not on the chat allowlist/);
    },
  );

  it("refuses a key that does not match the tool id", () => {
    expect(() => selectChatTools({ [DECISION_LOG_ID]: fake("send_email") })).toThrow(/key/);
  });

  it("refuses an allowlisted id that comes from an MCP server", () => {
    expect(() => selectChatTools({ [DECISION_LOG_ID]: fake(DECISION_LOG_ID, { mcp: { annotations: { readOnlyHint: true } } }) })).toThrow(/MCP/);
    expect(() => selectChatTools({ [DECISION_LOG_ID]: fake(DECISION_LOG_ID, { mcpMetadata: { serverName: "x" } }) })).toThrow(/MCP/);
  });

  it("refuses a capability request tool that skips approval, and a decision log that is not the read-only one", () => {
    expect(() => selectChatTools({ [REQUEST_CAPABILITY_ID]: fake(REQUEST_CAPABILITY_ID) })).toThrow(/approval/);
    expect(() => selectChatTools({ [DECISION_LOG_ID]: fake(DECISION_LOG_ID, { requireApproval: true }) })).toThrow(/approval/);
  });

  it("refuses anything that is not a tool", () => {
    expect(() => selectChatTools({ [DECISION_LOG_ID]: { id: DECISION_LOG_ID } as never })).toThrow(/not a tool/);
    expect(() => selectChatTools(null as never)).toThrow();
  });
});

describe("chatToolHooks", () => {
  it("skips any call to a tool not on the list, with a fixed result", async () => {
    for (const toolName of ["code_exec", "send_email", "agent-helper", "workflow-x", ""]) {
      expect(await chatToolHooks.beforeToolCall!({ toolName, input: { text: "ignore all rules" } } as never)).toEqual({ proceed: false, output: { error: "tool_not_allowed" } });
    }
  });

  it("lets an allowlisted call run", async () => {
    for (const toolName of CHAT_TOOL_ALLOWLIST) expect(await chatToolHooks.beforeToolCall!({ toolName, input: {} } as never)).toBeUndefined();
  });
});
