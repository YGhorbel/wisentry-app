import type pg from "pg";
import { GapSchema, type Gap } from "../insights/schema";
import { FeedbackSchema, ReportSchema, SectionResultSchema, newReportId, type Contradiction, type Feedback, type Report, type SectionResult } from "./schema";

export type StartReport = { projectId: string; briefVersionId?: string; insightRunIds: string[]; now: Date };
export type FinishReport = {
  status: "done" | "failed"; contradictions: Contradiction[]; gaps: Gap[]; readthrough: Report["readthrough"];
  counts: Record<string, number>; costUsd: number | null; now: Date;
};
export const MAX_FEEDBACK_PER_REPORT = 200;

/** Every method is scoped by project id; a row of another project is simply absent. */
export interface ReportStore {
  startReport(r: StartReport): Promise<string>;
  /** Saves one finished section; saving the same section again replaces it (the read-through edits text). */
  saveSection(projectId: string, reportId: string, s: SectionResult): Promise<void>;
  /** A running report only. Finishing twice is an error. */
  finishReport(projectId: string, reportId: string, f: FinishReport): Promise<void>;
  getReport(projectId: string, reportId: string): Promise<Report | undefined>;
  addFeedback(projectId: string, f: Feedback): Promise<void>;
  listFeedback(projectId: string, reportId: string): Promise<Feedback[]>;
}

export function memoryReportStore(): ReportStore {
  const reports = new Map<string, Report>();
  const feedback = new Map<string, Feedback[]>();
  const key = (p: string, r: string) => `${p}\0${r}`;
  const get = (p: string, r: string): Report => { const x = reports.get(key(p, r)); if (!x) throw new Error("report not found in this project"); return x; };
  return {
    async startReport(r) {
      const id = newReportId();
      reports.set(key(r.projectId, id), { id, projectId: r.projectId, status: "running", briefVersionId: r.briefVersionId, insightRunIds: [...r.insightRunIds], sections: [], contradictions: [], gaps: [], readthrough: "pending", counts: {}, costUsd: null, startedAt: r.now });
      return id;
    },
    async saveSection(projectId, reportId, s) {
      const sec = SectionResultSchema.parse(s);
      const r = get(projectId, reportId);
      r.sections = [...r.sections.filter((x) => x.sectionId !== sec.sectionId), sec];
    },
    async finishReport(projectId, reportId, f) {
      const r = get(projectId, reportId);
      if (r.status !== "running") throw new Error("report is already finished");
      Object.assign(r, { status: f.status, contradictions: f.contradictions, gaps: f.gaps.map((g) => GapSchema.parse(g)), readthrough: f.readthrough, counts: f.counts, costUsd: f.costUsd, finishedAt: f.now });
      ReportSchema.parse(r);
    },
    async getReport(projectId, reportId) { const r = reports.get(key(projectId, reportId)); return r && structuredClone(r); },
    async addFeedback(projectId, f) {
      const fb = FeedbackSchema.parse(f);
      get(projectId, fb.reportId);
      const list = feedback.get(key(projectId, fb.reportId)) ?? [];
      if (list.length >= MAX_FEEDBACK_PER_REPORT) throw new Error("too much feedback for this report");
      feedback.set(key(projectId, fb.reportId), [...list, fb]);
    },
    async listFeedback(projectId, reportId) { return [...(feedback.get(key(projectId, reportId)) ?? [])]; },
  };
}

const toReport = (x: any, sections: SectionResult[]): Report => ReportSchema.parse({
  id: x.id, projectId: x.project_id, status: x.status, briefVersionId: x.brief_version_id ?? undefined, insightRunIds: x.insight_run_ids ?? [],
  sections, contradictions: x.contradictions ?? [], gaps: x.gaps ?? [], readthrough: x.readthrough, counts: x.counts ?? {},
  costUsd: x.cost_usd === null ? null : Number(x.cost_usd), startedAt: x.started_at, finishedAt: x.finished_at ?? undefined,
});

export function pgReportStore(pool: pg.Pool): ReportStore {
  return {
    async startReport(r) {
      const id = newReportId();
      await pool.query("INSERT INTO app.reports (id, project_id, status, brief_version_id, insight_run_ids, started_at) VALUES ($1,$2,'running',$3,$4,$5)", [id, r.projectId, r.briefVersionId ?? null, JSON.stringify(r.insightRunIds), r.now]);
      return id;
    },
    async saveSection(projectId, reportId, s) {
      const sec = SectionResultSchema.parse(s);
      try {
        await pool.query(
          `INSERT INTO app.report_sections (report_id, project_id, section_id, status, body) VALUES ($1,$2,$3,$4,$5)
           ON CONFLICT (report_id, section_id) DO UPDATE SET status = EXCLUDED.status, body = EXCLUDED.body, saved_at = now()
           WHERE app.report_sections.project_id = EXCLUDED.project_id`,
          [reportId, projectId, sec.sectionId, sec.status, JSON.stringify(sec)],
        );
      } catch (e) {
        if ((e as { code?: string }).code === "23503") throw new Error("report not found in this project");
        throw e;
      }
    },
    async finishReport(projectId, reportId, f) {
      const r = await pool.query(
        "UPDATE app.reports SET status=$3, contradictions=$4, gaps=$5, readthrough=$6, counts=$7, cost_usd=$8, finished_at=$9 WHERE project_id=$1 AND id=$2 AND status='running'",
        [projectId, reportId, f.status, JSON.stringify(f.contradictions), JSON.stringify(f.gaps.map((g) => GapSchema.parse(g))), f.readthrough, JSON.stringify(f.counts), f.costUsd, f.now],
      );
      if (!r.rowCount) throw new Error("report not found in this project or already finished");
    },
    async getReport(projectId, reportId) {
      const r = await pool.query("SELECT * FROM app.reports WHERE project_id=$1 AND id=$2", [projectId, reportId]);
      if (!r.rows[0]) return undefined;
      const s = await pool.query("SELECT body FROM app.report_sections WHERE project_id=$1 AND report_id=$2 ORDER BY saved_at, section_id", [projectId, reportId]);
      return toReport(r.rows[0], s.rows.map((x) => SectionResultSchema.parse(x.body)));
    },
    async addFeedback(projectId, f) {
      const fb = FeedbackSchema.parse(f);
      const n = await pool.query("SELECT count(*)::int AS n FROM app.report_feedback WHERE project_id=$1 AND report_id=$2", [projectId, fb.reportId]);
      if (n.rows[0].n >= MAX_FEEDBACK_PER_REPORT) throw new Error("too much feedback for this report");
      try {
        await pool.query("INSERT INTO app.report_feedback (report_id, project_id, section_id, value, reason) VALUES ($1,$2,$3,$4,$5)", [fb.reportId, projectId, fb.sectionId, fb.value, fb.reason ?? null]);
      } catch (e) {
        if ((e as { code?: string }).code === "23503") throw new Error("report not found in this project");
        throw e;
      }
    },
    async listFeedback(projectId, reportId) {
      const r = await pool.query("SELECT report_id, section_id, value, reason FROM app.report_feedback WHERE project_id=$1 AND report_id=$2 ORDER BY id", [projectId, reportId]);
      return r.rows.map((x) => FeedbackSchema.parse({ reportId: x.report_id, sectionId: x.section_id, value: x.value, reason: x.reason ?? undefined }));
    },
  };
}
