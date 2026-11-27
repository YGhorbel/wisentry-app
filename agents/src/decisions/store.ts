import { z } from "zod";
import { GATES } from "../inbox/schema";
import { REPORT_ID_RE, SectionId } from "../report/schema";

/**
 * H11 (ADR #158 D5 step 1): the decision log is the `app.decision_log` view (migration 0039), not a table. It unions decided inbox items,
 * report feedback and Brief versions, and holds ids, enums and times only: never `detail`, `resume`, Brief `content` or `decided_by`.
 * There is no writer; each row is written by its own source. A table (D5 step 2) waits for its first consumer.
 */
export const DECIDED_STATUSES = ["approved", "declined", "expired", "cancelled"] as const;
export const FEEDBACK_REASONS = ["wrong", "unclear", "not_useful", "missing"] as const;
export const BRIEF_CREATORS = ["site", "user", "guide", "inference"] as const;
export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

const ProjectId = z.string().min(1).max(200);
const base = { projectId: ProjectId, id: z.string().min(1).max(200), at: z.date() };

export const Decision = z.discriminatedUnion("source", [
  z.object({ source: z.literal("inbox"), ...base, gate: z.enum(GATES), status: z.enum(DECIDED_STATUSES) }).strict(),
  z.object({
    source: z.literal("report_feedback"), ...base,
    reportId: z.string().regex(REPORT_ID_RE), sectionId: SectionId, value: z.enum(["up", "down"]), reason: z.enum(FEEDBACK_REASONS).nullable(),
  }).strict(),
  z.object({ source: z.literal("brief"), ...base, version: z.number().int().min(1), createdBy: z.enum(BRIEF_CREATORS) }).strict(),
]);
export type Decision = z.infer<typeof Decision>;

export const ListInput = z.object({ projectId: ProjectId, limit: z.number().int().min(1).max(MAX_LIMIT).default(DEFAULT_LIMIT) });
export type ListOptions = { limit?: number };

export interface DecisionLogStore {
  /** One project's decisions, newest first (ties: source, then id), at most `limit` (default 50). */
  list(projectId: string, opts?: ListOptions): Promise<Decision[]>;
}

/** Newest first; ties broken by source then id descending, byte order, as the pg store orders with COLLATE "C". */
export function compareDecisions(a: Decision, b: Decision): number {
  const t = b.at.getTime() - a.at.getTime();
  if (t) return t;
  if (a.source !== b.source) return a.source < b.source ? -1 : 1;
  return a.id === b.id ? 0 : a.id < b.id ? 1 : -1;
}
