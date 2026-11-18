import { randomBytes } from "node:crypto";
import { z } from "zod";

/** Contracts for the evidence ledger (X01) and the Verifier (P02). 02-agent-design.md 3 and 3.1. */

const ALPHABET = "abcdefghijklmnopqrstuvwxyz0123456789";
function suffix(n = 20): string {
  const bytes = randomBytes(n);
  let s = "";
  for (let i = 0; i < n; i++) s += ALPHABET[bytes[i] % ALPHABET.length];
  return s;
}

export const EVIDENCE_ID_RE = /^ev_[a-z0-9]{20}$/;
export const SOURCE_ID_RE = /^src_[a-z0-9]{20}$/;
export const CLAIM_ID_RE = /^clm_[a-z0-9]{20}$/;
export const newEvidenceId = (): string => `ev_${suffix()}`;
export const newSourceId = (): string => `src_${suffix()}`;
export const newClaimId = (): string => `clm_${suffix()}`;

export const MAX_EVIDENCE_PER_CLAIM = 20;
export const MAX_CLAIM_CHARS = 600;

export const Kind = z.enum(["observed", "inferred", "hypothesised"]);
export type Kind = z.infer<typeof Kind>;
export const Strength = z.enum(["strong", "moderate", "weak"]);
export type Strength = z.infer<typeof Strength>;
export const ClaimType = z.enum(["demand", "objection", "segment", "competitor", "fact"]);
export type ClaimType = z.infer<typeof ClaimType>;
export const SourceType = z.enum(["page", "post", "linkup", "fixture", "answer", "review", "news"]);
export const ClaimStatus = z.enum(["verified", "downgraded", "rejected", "unverified"]);
export type ClaimStatus = z.infer<typeof ClaimStatus>;

/** Every reason code the Verifier can attach. Logged by name only, never with text. */
export const RULES = [
  "unknown_evidence_id", "span_missing", "language_missing", "out_of_window", "injection_suspected",
  "duplicate_thread", "no_valid_evidence", "below_threshold", "stale_data",
  "judge_partial", "judge_unsupported", "judge_unavailable",
] as const;
export const Rule = z.enum(RULES);
export type Rule = z.infer<typeof Rule>;

const iso = z.iso.datetime({ offset: true });

export const SourceDocSchema = z.object({
  id: z.string().regex(SOURCE_ID_RE),
  projectId: z.string().min(1).max(200),
  url: z.url().max(2000),
  sourceType: SourceType,
  fetchedAt: iso,
  publishedAt: iso.optional(),
  language: z.string().min(2).max(20).optional(),
  text: z.string().min(1),
  textHash: z.string().min(1),
  threadKey: z.string().min(1).max(300),
});
export type SourceDoc = z.infer<typeof SourceDocSchema>;

export const EvidenceRecordSchema = z
  .object({
    id: z.string().regex(EVIDENCE_ID_RE),
    projectId: z.string().min(1).max(200),
    sourceId: z.string().regex(SOURCE_ID_RE),
    quote: z.string().min(1).max(2000),
    spanStart: z.number().int().min(0),
    spanEnd: z.number().int().min(1),
    kind: Kind,
    language: z.string().min(2).max(20).optional(),
    publishedAt: iso.optional(),
    confidence: z.number().min(0).max(1),
    counterOf: z.string().regex(EVIDENCE_ID_RE).optional(),
    contentHash: z.string().min(1),
  })
  .refine((e) => e.spanEnd > e.spanStart, { message: "spanEnd must be after spanStart", path: ["spanEnd"] });
export type EvidenceRecord = z.infer<typeof EvidenceRecordSchema>;

export const ClaimInputSchema = z.object({
  text: z.string().trim().min(1).max(MAX_CLAIM_CHARS),
  claimType: ClaimType,
  evidenceIds: z
    .array(z.string().regex(EVIDENCE_ID_RE))
    .min(1)
    .max(MAX_EVIDENCE_PER_CLAIM)
    .refine((a) => new Set(a).size === a.length, { message: "duplicate evidence ids" }),
  strength: Strength,
  kind: Kind,
  window: z.object({ from: iso, to: iso }).refine((w) => Date.parse(w.to) >= Date.parse(w.from), { message: "window ends before it starts" }).optional(),
});
export type ClaimInput = z.infer<typeof ClaimInputSchema>;

export const JudgeVerdict = z.enum(["supported", "partial", "unsupported"]);
export type JudgeVerdict = z.infer<typeof JudgeVerdict>;

export const ClaimSchema = ClaimInputSchema.extend({
  id: z.string().regex(CLAIM_ID_RE),
  status: ClaimStatus,
  caveats: z.array(z.string().max(300)).max(20),
  reasons: z.array(Rule).max(40),
  judge: z.object({ model: z.string().max(200), verdict: JudgeVerdict, reason: z.string().max(300) }).optional(),
});
export type Claim = z.infer<typeof ClaimSchema>;
