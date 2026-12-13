import { randomSuffix } from "../listener/post";

/** AI visibility records (V2). Ids are prefixed random strings so a log line says what kind of row it is. */
export const newEntityId = (): string => `ent_${randomSuffix()}`;
export const newPromptId = (): string => `prm_${randomSuffix()}`;
export const newVisRunId = (): string => `vrun_${randomSuffix()}`;
export const newAnswerId = (): string => `ans_${randomSuffix()}`;

export type Cadence = "daily" | "weekly";
export type Origin = "brief" | "user" | "suggested" | "search_console";
export type Verdict = "positive" | "neutral" | "negative" | "mixed" | "other_meaning" | "other_company" | "no_info";
export const MENTION_VERDICTS: readonly Verdict[] = ["positive", "neutral", "negative", "mixed"];
export const isMention = (v: Verdict): boolean => MENTION_VERDICTS.includes(v);

export type Settings = { projectId: string; engines: string[]; cadence: Cadence; timezone: string; maxUsdRun: number; maxUsdMonth: number; paused: boolean; seededBriefVersion: number | null;
  /** Q5: the project's crawl page cap (1 to 200). Null keeps the wired caps; a value only ever lowers them (src/crawl-cap.ts). */
  crawlPageCap: number | null };
export const DEFAULT_SETTINGS = (projectId: string): Settings => ({ projectId, engines: [], cadence: "weekly", timezone: "UTC", maxUsdRun: 0.5, maxUsdMonth: 10, paused: false, seededBriefVersion: null, crawlPageCap: null });

export type Entity = { id: string; projectId: string; kind: "brand" | "competitor"; name: string; domains: string[]; aliases: string[]; entityKey: string; source: Origin; enabled: boolean };
export type Prompt = { id: string; projectId: string; text: string; textHash: string; tags: string[]; systemTags: string[]; source: Origin; enabled: boolean; language?: string; country?: string };

export type RunStatus = "running" | "done" | "failed" | "capped" | "cancelled";
export type VisRun = { id: string; projectId: string; runKey: string; triggeredBy: "schedule" | "manual"; status: RunStatus; stopReason?: string; attempt: number; quote?: unknown; costUsd: number | null; counts: Record<string, number>; startedAt: Date; finishedAt?: Date };
export type ClaimResult = { kind: "new"; runId: string; attempt: number } | { kind: "resumed"; runId: string; attempt: number } | { kind: "duplicate"; runId: string; status: RunStatus };

export type Citation = { url: string; title?: string; domain: string; index: number };
export type AnswerRow = {
  id: string; projectId: string; runId: string; promptId: string; engineId: string; surface: "api" | "scraped"; modelVersion: string; jobKey: string;
  askedAt: Date; day: string; status: "ok" | "failed" | "skipped"; reasonId?: string; text: string; textHash: string;
  citations: Citation[]; sources: { url: string; title?: string }[]; searchQueries: string[];
  inputTokens: number; outputTokens: number; costUsd: number; judgeStatus: "pending" | "judged" | "unjudged"; judgeVersion?: string;
};
export type MentionRow = {
  projectId: string; answerId: string; entityId: string; judgeVersion: string; verdict: Verdict; mentioned: boolean;
  position?: number; quoteStart?: number; quoteEnd?: number; quote?: string; judgeKind: "llm" | "jev"; judgeModel: string; confidence?: number;
};
export type DailyCell = { day: string; engineId: string; promptId: string; entityId: string; answers: number; mentioned: number; positionSum: number; positioned: number; positive: number; neutral: number; mixed: number; negative: number };

export class VisError extends Error {
  constructor(readonly code: "brand_exists" | "duplicate_entity" | "unknown_ref") { super(code); this.name = "VisError"; }
}
