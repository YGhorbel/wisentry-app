import { createDecisionLogTool } from "../chat/decision-log-tool";
import { safeEnabled, type RegistryEntry } from "./schema";

/**
 * Founder chat step 9: the registry entry for the planner's read-only `decision_log` tool. Kept in its own file so the chat
 * tools of step 7 can sit beside it with a one-line change to `buildRegistry`. The tool is built only to read its id and
 * description; it is never executed here, so the store is not needed.
 */
export function decisionLogEntry(): RegistryEntry {
  const tool = createDecisionLogTool({ memory: { decisions: { list: async () => [] } }, projectOf: () => null });
  return {
    id: tool.id, kind: "agent_tool", name: tool.id, description: tool.description.slice(0, 1000),
    risk: ["read_founder_data"], terms: "ok", termsCheckedOn: "2026-11-25", envNames: [], hosts: [], access: "read", runTypes: ["dev"], classes: "all",
    note: "reads this project's decision log; ids, enums and dates only; no outside service",
    enabled: safeEnabled(() => true),
  };
}
