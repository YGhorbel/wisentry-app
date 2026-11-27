import type { Brief } from "../brief/schema";
import type { InboxItem } from "../inbox/schema";
import type { Feedback } from "../report/schema";
import { compareDecisions, Decision, ListInput, type DecisionLogStore } from "./store";

/** A row of app.report_feedback, as the memory fake holds it. */
export type FeedbackRow = { id: number; projectId: string; reportId: string; sectionId: Feedback["sectionId"]; value: Feedback["value"]; reason: Feedback["reason"] | null; createdAt: Date };
/** A row of app.briefs; `content` is carried only to prove the log drops it. */
export type BriefRow = { id: number; projectId: string; version: number; createdBy: Brief["createdBy"]; createdAt: Date; content?: unknown };
export type DecisionSources = { inbox?: readonly InboxItem[]; feedback?: readonly FeedbackRow[]; briefs?: readonly BriefRow[] };

/** The memory fake applies the view's rules to the rows it is given (read at each call): decided inbox items only, ids, enums and times only. */
export function memoryDecisionLogStore(src: DecisionSources): DecisionLogStore {
  return {
    async list(projectId, opts = {}) {
      const q = ListInput.parse({ projectId, limit: opts.limit });
      const out: Decision[] = [];
      for (const x of src.inbox ?? []) {
        if (x.projectId !== q.projectId || x.status === "open" || !x.decidedAt) continue;
        out.push(Decision.parse({ source: "inbox", projectId: x.projectId, id: x.id, at: x.decidedAt, gate: x.gate, status: x.status }));
      }
      for (const x of src.feedback ?? []) {
        if (x.projectId !== q.projectId) continue;
        out.push(Decision.parse({ source: "report_feedback", projectId: x.projectId, id: String(x.id), at: x.createdAt, reportId: x.reportId, sectionId: x.sectionId, value: x.value, reason: x.reason ?? null }));
      }
      for (const x of src.briefs ?? []) {
        if (x.projectId !== q.projectId) continue;
        out.push(Decision.parse({ source: "brief", projectId: x.projectId, id: String(x.id), at: x.createdAt, version: x.version, createdBy: x.createdBy }));
      }
      return out.sort(compareDecisions).slice(0, q.limit);
    },
  };
}
