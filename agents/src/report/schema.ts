import { z } from "zod";
import { CLAIM_ID_RE } from "../ledger/schema";
import { GapSchema, INSIGHT_RUN_ID_RE } from "../insights/schema";
import { randomSuffix } from "../listener/post";
import { ExperimentSchema, MAX_EXPERIMENTS } from "./experiments-schema";

/** Contracts for the Evidence Report (R01, brick 7). 02-agent-design.md 5.6. Every sentence points at claims; counts are made by code. */
export const REPORT_ID_RE = /^rpt_[a-z0-9]{20}$/;
export const SENTENCE_ID_RE = /^snt_[a-z0-9]{20}$/;
export const newReportId = (): string => `rpt_${randomSuffix()}`;
export const newSentenceId = (): string => `snt_${randomSuffix()}`;

export const SECTION_IDS = ["executive", "audience", "geography", "demand_objections", "experiments", "evidence"] as const;
export const SectionId = z.enum(SECTION_IDS);
export type SectionId = z.infer<typeof SectionId>;
export const MAX_SENTENCE_CHARS = 300;
export const MAX_CLAIMS_PER_SENTENCE = 5;

export const SentenceSchema = z.object({
  id: z.string().regex(SENTENCE_ID_RE),
  text: z.string().min(1).max(MAX_SENTENCE_CHARS),
  claimIds: z.array(z.string().regex(CLAIM_ID_RE)).min(1).max(MAX_CLAIMS_PER_SENTENCE),
}).strict();
export type Sentence = z.infer<typeof SentenceSchema>;

/** A number made by code, shown beside the text and never written by a model. */
export const FactSchema = z.object({ label: z.string().max(80), value: z.number(), claimId: z.string().regex(CLAIM_ID_RE).optional() }).strict();
export type Fact = z.infer<typeof FactSchema>;

export const SectionStatus = z.enum(["ready", "gap", "failed"]);
export const SectionResultSchema = z.object({
  sectionId: SectionId,
  status: SectionStatus,
  sentences: z.array(SentenceSchema).max(40),
  facts: z.array(FactSchema).max(100),
  gaps: z.array(GapSchema).max(200),
  /** Dropped sentences by reason id (never their text). */
  dropped: z.record(z.string(), z.number().int().min(0)),
  model: z.string().max(200).optional(),
  /** Only the experiments section carries these (brick 10). Optional, so rows saved before it still parse. */
  experiments: z.array(ExperimentSchema).max(MAX_EXPERIMENTS).optional(),
  usage: z.object({ inputTokens: z.number().int().min(0), outputTokens: z.number().int().min(0) }),
}).strict();
export type SectionResult = z.infer<typeof SectionResultSchema>;

export const ContradictionSchema = z.object({
  claimA: z.string().regex(CLAIM_ID_RE), claimB: z.string().regex(CLAIM_ID_RE), reason: z.string().max(200),
}).strict();
export type Contradiction = z.infer<typeof ContradictionSchema>;

export const ReadThrough = z.enum(["applied", "skipped", "reverted", "pending"]);
export const ReportStatus = z.enum(["running", "done", "failed"]);
export type ReportStatus = z.infer<typeof ReportStatus>;

export const ReportSchema = z.object({
  id: z.string().regex(REPORT_ID_RE),
  projectId: z.string().min(1).max(200),
  status: ReportStatus,
  briefVersionId: z.string().max(200).optional(),
  insightRunIds: z.array(z.string().regex(INSIGHT_RUN_ID_RE)).max(10),
  sections: z.array(SectionResultSchema).max(SECTION_IDS.length),
  contradictions: z.array(ContradictionSchema).max(50),
  gaps: z.array(GapSchema).max(200),
  readthrough: ReadThrough,
  counts: z.record(z.string(), z.number()),
  costUsd: z.number().min(0).nullable(),
  startedAt: z.date(),
  finishedAt: z.date().optional(),
}).strict();
export type Report = z.infer<typeof ReportSchema>;

export const FeedbackSchema = z.object({
  reportId: z.string().regex(REPORT_ID_RE),
  sectionId: SectionId,
  value: z.enum(["up", "down"]),
  reason: z.enum(["wrong", "unclear", "not_useful", "missing"]).optional(),
}).strict();
export type Feedback = z.infer<typeof FeedbackSchema>;
