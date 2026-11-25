import { Tool, type ToolHooks } from "@mastra/core/tools";
import { z } from "zod";
import { DECISION_LOG_ID } from "./decision-log-tool";
import { REQUEST_CAPABILITY_ID } from "./request-capability";
import { asModelData } from "./tool-data";

/**
 * Founder chat step 8a: the chat agent's tools come only from this explicit list. The decision log reads ids, enums and dates;
 * the capability request writes one inbox item, and only after the founder approves the call. Nothing on the list runs code
 * or sends anything out of the system (the "lethal trifecta": private data plus untrusted text plus a way out), and an MCP
 * tool is refused even under an allowlisted id, because MCP stays off (H23) and its annotations are untrusted.
 */
export const CHAT_TOOL_ALLOWLIST = [DECISION_LOG_ID, REQUEST_CAPABILITY_ID] as const;
export type ChatToolId = (typeof CHAT_TOOL_ALLOWLIST)[number];

/** Names that suggest code execution or a send-out path. No allowlisted id may ever match (a test holds this). */
export const SEND_OUT_OR_EXEC = /exec|code|shell|bash|python|eval|sandbox|send|mail|post|publish|webhook|http|fetch|browse|upload|write/i;

/** Approval each allowlisted tool must declare: the read-only tool needs none, the writing tool always needs it. */
const APPROVAL: Record<ChatToolId, boolean> = { [DECISION_LOG_ID]: false, [REQUEST_CAPABILITY_ID]: true };

const ALLOWED: ReadonlySet<string> = new Set(CHAT_TOOL_ALLOWLIST);
const Candidates = z.record(z.string().max(80), z.unknown());
/** An id fit for an error message: a candidate id is code-chosen, but it is still trimmed to plain characters. */
const shown = (id: string) => id.replace(/[^a-z0-9_-]/gi, "?").slice(0, 60);

type AnyTool = Tool<unknown, unknown, unknown, unknown, never, string>;

/**
 * The chat tools, keyed by id, each a copy whose model view is delimited data (`asModelData`). Throws on anything off the
 * list, a key that is not the tool's id, a non-tool, an MCP tool, or an approval setting other than the one the list fixes.
 */
export function selectChatTools<T extends Partial<Record<ChatToolId, unknown>>>(candidates: T): { [K in keyof T & ChatToolId]: AnyTool } {
  const parsed = Candidates.parse(candidates);
  const out: Record<string, AnyTool> = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (!ALLOWED.has(key)) throw new Error(`chat tool "${shown(key)}" is not on the chat allowlist`);
    if (!(value instanceof Tool)) throw new Error(`chat tool "${shown(key)}" is not a tool`);
    const tool = value as AnyTool & { mcp?: unknown; mcpMetadata?: unknown };
    if (tool.id !== key) throw new Error(`chat tool key "${shown(key)}" does not match its tool id`);
    if (tool.mcp != null || tool.mcpMetadata != null) throw new Error(`chat tool "${shown(key)}" comes from MCP, which stays off`);
    const needsApproval = tool.requireApproval === true;
    if (needsApproval !== APPROVAL[key as ChatToolId] || (typeof tool.requireApproval === "function")) {
      throw new Error(`chat tool "${shown(key)}" must ${APPROVAL[key as ChatToolId] ? "always" : "never"} require approval`);
    }
    out[key] = asModelData(tool);
  }
  return out as { [K in keyof T & ChatToolId]: AnyTool };
}

/**
 * Agent hooks that skip any tool call outside the list (a client tool, a toolset or a subagent passed at call time), with a
 * fixed result that carries no input. Allowlisted calls run as normal, approval included.
 */
export const chatToolHooks: ToolHooks = {
  beforeToolCall: ({ toolName }) => (ALLOWED.has(toolName) ? undefined : { proceed: false, output: { error: "tool_not_allowed" } }),
};
