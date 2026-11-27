import { z } from "zod";
import { BRIEF_CREATORS, compareDecisions, DECIDED_STATUSES, FEEDBACK_REASONS, type Decision, type DecisionLogStore } from "../decisions/store";
import { GATES } from "../inbox/schema";
import { REPORT_ID_RE, SectionId } from "../report/schema";

/**
 * H12 (ADR #158 D5 step 1): the Studio memory read, the project's last decisions from the H11 decision log (app.decision_log). Read only:
 * nothing here writes. Ids, enums and times only (plus the Brief version number), never `detail`, `resume`, Brief `content` or `decided_by`.
 * The project comes from the trusted headers through the route; a row from any other project is dropped here as well as in the store.
 */
export type MemoryDeps = { decisions: Pick<DecisionLogStore, "list"> };

/** Newest decisions returned by one read. */
export const MEMORY_LIMIT = 50;
/** The route takes no query parameters: the project comes from the headers and the limit is fixed, so any parameter is a bad request. */
export const MemoryQuery = z.strictObject({});

const Iso = z.iso.datetime();
const InboxId = z.string().regex(/^inb_[a-z0-9]{20}$/);
/** report_feedback and briefs ids are bigserials, read as text by the view. */
const SerialId = z.string().regex(/^[1-9][0-9]{0,18}$/);

export const MemoryRowSchema = z.discriminatedUnion("source", [
  z.strictObject({ source: z.literal("inbox"), id: InboxId, at: Iso, gate: z.enum(GATES), status: z.enum(DECIDED_STATUSES) }),
  z.strictObject({
    source: z.literal("report_feedback"), id: SerialId, at: Iso,
    reportId: z.string().regex(REPORT_ID_RE), sectionId: SectionId, value: z.enum(["up", "down"]), reason: z.enum(FEEDBACK_REASONS).nullable(),
  }),
  z.strictObject({ source: z.literal("brief"), id: SerialId, at: Iso, version: z.number().int().min(1), createdBy: z.enum(BRIEF_CREATORS) }),
]);
export type MemoryRow = z.infer<typeof MemoryRowSchema>;
export const MemorySchema = z.strictObject({ rows: z.array(MemoryRowSchema).max(MEMORY_LIMIT) });
export type Memory = z.infer<typeof MemorySchema>;

/** Each field is picked by name, so nothing the store adds can reach the response. */
function row(d: Decision): MemoryRow {
  const b = { id: d.id, at: d.at.toISOString() };
  if (d.source === "inbox") return { source: "inbox", ...b, gate: d.gate, status: d.status };
  if (d.source === "report_feedback") return { source: "report_feedback", ...b, reportId: d.reportId, sectionId: d.sectionId, value: d.value, reason: d.reason };
  return { source: "brief", ...b, version: d.version, createdBy: d.createdBy };
}

/** The project's last 50 decisions, newest first. The output is checked against MemorySchema before it leaves; a bad row throws. */
export async function readMemory(deps: MemoryDeps, projectId: string): Promise<Memory> {
  const rows = (await deps.decisions.list(projectId, { limit: MEMORY_LIMIT })).filter((d) => d.projectId === projectId);
  return MemorySchema.parse({ rows: rows.sort(compareDecisions).slice(0, MEMORY_LIMIT).map(row) });
}
