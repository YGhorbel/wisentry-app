import { randomBytes } from "node:crypto";
import { z } from "zod";
import { CLAIM_ID_RE, ClaimType, EVIDENCE_ID_RE, Strength, type ClaimStatus } from "../ledger/schema";

/** Contracts for the Insight modes (I10), themes (I01) and quotes (I05). 02-agent-design.md 3 and 5.5. */

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
function suffix(n = 20): string {
  const bytes = randomBytes(n);
  let s = "";
  for (let i = 0; i < n; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
}
export const INSIGHT_RUN_ID_RE = /^irun_[a-z0-9]{20}$/;
export const THEME_ID_RE = /^thm_[a-z0-9]{20}$/;
export const INSIGHT_ID_RE = /^ins_[a-z0-9]{20}$/;
export const newInsightRunId = (): string => `irun_${suffix()}`;
export const newThemeId = (): string => `thm_${suffix()}`;
export const newInsightId = (): string => `ins_${suffix()}`;

export const InsightMode = z.enum(["explore", "segments", "objections"]);
export type InsightMode = z.infer<typeof InsightMode>;
export const InsightType = z.enum(["segment", "objection", "demand", "competitor"]);
export type InsightType = z.infer<typeof InsightType>;
export const Confidence = z.enum(["high", "medium", "low"]);
export type Confidence = z.infer<typeof Confidence>;

export const MAX_DRAFT_CLAIMS = 12;

/** What an insight agent may return. Ids are not pattern-checked here: the guard and the Verifier decide what an id is worth. */
export const DraftClaimSchema = z.object({
  text: z.string().max(400),
  claimType: ClaimType,
  evidenceIds: z.array(z.string().max(60)).min(1).max(10),
  strength: Strength,
  kind: z.enum(["observed", "inferred"]),
}).strict();
export type DraftClaim = z.infer<typeof DraftClaimSchema>;
export const InsightAnswerSchema = z.object({ claims: z.array(DraftClaimSchema).max(MAX_DRAFT_CLAIMS) }).strict();
export type InsightAnswer = z.infer<typeof InsightAnswerSchema>;

export const ThemeSchema = z.object({
  id: z.string().regex(THEME_ID_RE),
  projectId: z.string().min(1).max(200),
  runId: z.string().regex(INSIGHT_RUN_ID_RE),
  label: z.string().max(60).optional(),
  evidenceIds: z.array(z.string().regex(EVIDENCE_ID_RE)).min(3).max(40),
  size: z.number().int().min(3),
}).strict();
export type Theme = z.infer<typeof ThemeSchema>;

export const InsightSchema = z.object({
  id: z.string().regex(INSIGHT_ID_RE),
  projectId: z.string().min(1).max(200),
  runId: z.string().regex(INSIGHT_RUN_ID_RE),
  type: InsightType,
  claimId: z.string().regex(CLAIM_ID_RE),
  themeId: z.string().regex(THEME_ID_RE).optional(),
  confidence: Confidence,
}).strict();
export type Insight = z.infer<typeof InsightSchema>;

export const GapSchema = z.object({
  reason: z.string().min(1).max(80),
  claimId: z.string().regex(CLAIM_ID_RE).optional(),
  themeId: z.string().regex(THEME_ID_RE).optional(),
}).strict();
export type Gap = z.infer<typeof GapSchema>;

export type InsightRunStatus = "running" | "suspended" | "done" | "cancelled" | "failed";
export type InsightRunRecord = {
  id: string; projectId: string; mode: InsightMode; status: InsightRunStatus; stopReason?: string; quote: unknown;
  counts: Record<string, number>; calls: number; inputTokens: number; outputTokens: number; costUsd: number | null;
  gaps: Gap[]; startedAt: Date; finishedAt?: Date;
};

/** Verified and strong is high; a verified moderate or downgraded moderate claim is medium; anything weaker is low. */
export function confidenceOf(status: ClaimStatus, strength: z.infer<typeof Strength>): Confidence {
  if (status === "verified" && strength === "strong") return "high";
  if ((status === "verified" || status === "downgraded") && strength === "moderate") return "medium";
  return "low";
}
