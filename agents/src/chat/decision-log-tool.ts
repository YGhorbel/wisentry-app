import { createTool } from "@mastra/core/tools";
import type { RequestContext } from "@mastra/core/request-context";
import { z } from "zod";
import { MEMORY_LIMIT, MemoryRowSchema, readMemory, type Memory as StudioMemory, type MemoryDeps, type MemoryRow } from "../studio/memory";

/**
 * Founder chat step 9: the planner's read-only view of the project's last decisions (the H11 decision log through the H12 read).
 * Ids, enums and dates only, never Brief content, inbox detail or who decided. Each row carries a valid-from and valid-to date
 * (Graphiti's idea, without Graphiti): a newer Brief version supersedes the older one, a newer vote on the same report section
 * supersedes the older vote, and inbox decisions are never superseded. The window is the newest 50 rows, so any row that
 * supersedes a row in the window is itself in the window and `validTo` is exact.
 * The project comes from the trusted request context through `projectOf`; the tool takes no input.
 */

export const DECISION_LOG_ID = "decision_log" as const;
/** Rows the model sees: current rows only, at most 20 (about 70 tokens a row against a 3000-token history budget). */
export const DECISION_LOG_MODEL_ROWS = 20;

const Iso = z.iso.datetime();
export const DecisionLogEntry = z.strictObject({ row: MemoryRowSchema, validFrom: Iso, validTo: Iso.nullable() });
export type DecisionLogEntry = z.infer<typeof DecisionLogEntry>;
export const DecisionLogToolOutput = z.union([
  z.strictObject({ entries: z.array(DecisionLogEntry).max(MEMORY_LIMIT) }),
  z.strictObject({ error: z.literal("no_project") }),
]);
export type DecisionLogToolOutput = z.infer<typeof DecisionLogToolOutput>;

export type DecisionLogToolDeps = { memory: MemoryDeps; projectOf: (rc: RequestContext | undefined) => string | null };

/** True when `b` is newer than `a`: a later time, or the same time and a higher serial id (compared as numbers). */
function newer(a: MemoryRow, b: MemoryRow): boolean {
  const t = Date.parse(b.at) - Date.parse(a.at);
  return t > 0 || (t === 0 && BigInt(b.id) > BigInt(a.id));
}

function supersededAt(row: MemoryRow, all: readonly MemoryRow[]): string | null {
  if (row.source === "inbox") return null;
  let next: MemoryRow | null = null;
  for (const o of all) {
    if (o === row || o.source !== row.source) continue;
    if (row.source === "brief") {
      if (o.source !== "brief" || o.version <= row.version) continue;
      if (!next || (next.source === "brief" && o.version < next.version)) next = o;
    } else {
      if (o.source !== "report_feedback" || o.reportId !== row.reportId || o.sectionId !== row.sectionId || !newer(row, o)) continue;
      if (!next || newer(o, next)) next = o;
    }
  }
  return next ? next.at : null;
}

/** Adds valid-from and valid-to to each row, keeping the newest-first order. */
export function withValidity(memory: StudioMemory): DecisionLogEntry[] {
  return memory.rows.map((row) => ({ row, validFrom: row.at, validTo: supersededAt(row, memory.rows) }));
}

/** The compact view the model sees: current rows only, capped, plus the counts. The full entries stay in the tool output. */
function modelView(output: DecisionLogToolOutput) {
  if ("error" in output) return { type: "json" as const, value: { error: output.error } };
  const current = output.entries.filter((e) => e.validTo === null);
  return {
    type: "json" as const,
    value: { current: current.slice(0, DECISION_LOG_MODEL_ROWS).map((e) => e.row), total: output.entries.length, superseded: output.entries.length - current.length },
  };
}

export function createDecisionLogTool(deps: DecisionLogToolDeps) {
  return createTool({
    id: "decision_log",
    description: "This project's last decisions (inbox approvals, report votes, Brief versions) as ids, enums and dates, each with the date it stopped being current. Takes no input.",
    inputSchema: z.strictObject({}),
    outputSchema: DecisionLogToolOutput,
    toModelOutput: (output) => modelView(DecisionLogToolOutput.parse(output)),
    execute: async (_input, context) => {
      const projectId = deps.projectOf(context?.requestContext);
      if (!projectId) return { error: "no_project" as const };
      return DecisionLogToolOutput.parse({ entries: withValidity(await readMemory(deps.memory, projectId)) });
    },
  });
}
