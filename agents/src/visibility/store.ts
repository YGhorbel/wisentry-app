import type { AnswerRow, ClaimResult, DailyCell, Entity, MentionRow, Prompt, RunStatus, Settings, VisRun } from "./types";

/** Everything the visibility workflow and routes read or write. Two implementations: memory (tests, dev) and Postgres. */
export interface VisStore {
  getSettings(projectId: string): Promise<Settings>;
  saveSettings(s: Settings): Promise<Settings>;
  listEntities(projectId: string): Promise<Entity[]>;
  /** Insert or update by (project, entityKey). A second brand for a project throws VisError("brand_exists"). */
  saveEntity(e: Entity): Promise<Entity>;
  deleteEntity(projectId: string, id: string): Promise<boolean>;
  listPrompts(projectId: string): Promise<Prompt[]>;
  /** Insert or update by (project, textHash). */
  savePrompt(p: Prompt): Promise<Prompt>;
  /** A failed run, or a "running" one older than staleAfterMs (default 30 min; the project lease keeps a live run from being taken), is resumed with attempt + 1. */
  claimRun(r: { projectId: string; runKey: string; triggeredBy: "schedule" | "manual"; now: Date; staleAfterMs?: number }): Promise<ClaimResult>;
  finishRun(projectId: string, runId: string, f: { status: RunStatus; stopReason?: string; quote?: unknown; costUsd: number | null; counts: Record<string, number>; now: Date }): Promise<void>;
  getRun(projectId: string, runId: string): Promise<VisRun | undefined>;
  jobDone(projectId: string, jobKey: string): Promise<boolean>;
  /** Append-only. A job key already stored is ignored, so a retry never pays or stores twice. */
  insertAnswer(a: AnswerRow): Promise<"inserted" | "ignored">;
  pendingAnswers(projectId: string, runId: string): Promise<AnswerRow[]>;
  markJudged(projectId: string, answerId: string, status: "judged" | "unjudged", judgeVersion?: string): Promise<void>;
  writeMentions(rows: MentionRow[]): Promise<void>;
  /** Rebuild every daily cell of one project and day from judged answers and their mentions. Safe to run twice. */
  rebuildDaily(projectId: string, day: string): Promise<void>;
  readRollups(projectId: string, fromDay: string): Promise<DailyCell[]>;
  readAnswers(projectId: string, q: { fromDay: string; engineId?: string; limit: number }): Promise<AnswerRow[]>;
  /** Mention rows of some answers (any judge version recorded on the answer is not filtered here; callers pass the answers they want). */
  readMentions(projectId: string, answerIds: string[]): Promise<MentionRow[]>;
  /** When the latest finished run of the project ended. */
  lastRunAt(projectId: string): Promise<Date | undefined>;
  /** Dollars spent on answers asked in a month ("YYYY-MM"). */
  monthSpendUsd(projectId: string, month: string): Promise<number>;
}
