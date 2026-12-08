import { z } from "zod";

/** Brief fields the Guide can fill, in the order it asks: essentials first, then sharpen. */
export const ESSENTIALS = ["product", "objective"] as const;
export const SHARPEN = ["audience", "problem", "competitors", "targetCommunities", "countries", "keywords"] as const;
export type AskField = (typeof ESSENTIALS)[number] | (typeof SHARPEN)[number];
export const ASK_ORDER: readonly AskField[] = [...ESSENTIALS, ...SHARPEN];

/** The six fields the Brief panel counts ("2 of 6"). */
export const PANEL_FIELDS = ["product", "audience", "problem", "objective", "competitors", "countries"] as const;

export const LIST_FIELDS = ["competitors", "targetCommunities", "keywords", "negativeKeywords", "languages", "countries"] as const;
export const TEXT_FIELDS = ["product", "oneLiner", "audience", "problem", "objective"] as const;
export type ListField = (typeof LIST_FIELDS)[number];
export type TextField = (typeof TEXT_FIELDS)[number];
export type PatchField = ListField | TextField;
export const PATCH_FIELDS: readonly PatchField[] = [...TEXT_FIELDS, ...LIST_FIELDS];

/** Goal chips (03 section 2). The default when the founder never picks one is audience discovery. */
export const OBJECTIVES = ["audience discovery", "demand", "competitors", "countries"] as const;
export const DEFAULT_OBJECTIVE = "audience discovery";

export const Intent = z.enum(["answer", "correction", "question", "continue", "off-topic"]);
export type Intent = z.infer<typeof Intent>;

const text = z.string().trim().min(1).max(500);
const list = z.array(z.string().trim().min(1).max(120)).max(30);

/** Values only. Statuses are set by code, never by the model. */
export const BriefPatchSchema = z.object({
  product: text.optional(), oneLiner: text.optional(), audience: text.optional(), problem: text.optional(), objective: text.optional(),
  competitors: list.optional(), targetCommunities: list.optional(), keywords: list.optional(), negativeKeywords: list.optional(),
  languages: list.optional(), countries: list.optional(),
});
export type BriefPatch = z.infer<typeof BriefPatchSchema>;

export const UnderstandSchema = z.object({
  intent: Intent,
  briefPatch: BriefPatchSchema.optional(),
  /** A web address the founder wants read (code also detects URLs; this only helps when written oddly). */
  urlToRead: z.string().max(2048).optional(),
});
export type Understood = z.infer<typeof UnderstandSchema>;

export const InferSchema = z.object({
  fields: z.array(z.object({ field: z.enum(PATCH_FIELDS as unknown as [PatchField, ...PatchField[]]), value: z.union([z.string().max(2000), z.array(z.string().max(500)).max(60)]), basis: z.string().min(1).max(160) })).max(12),
});
export type Inferred = z.infer<typeof InferSchema>;

/** The business classes (C1's BUSINESS_CLASSES; a test keeps them equal). Copied, not imported: the class packs import this file. */
export const CLASS_CHOICES = ["b2c", "b2b", "b2b2c"] as const;

/** What a client may send for one turn. Identity and thread are never in the body. */
export const TURN_MAX_CHARS = 2000;
const editValue = (field: PatchField, value: string | string[]) => ((LIST_FIELDS as readonly string[]).includes(field) ? Array.isArray(value) : !Array.isArray(value));
export const TurnInputSchema = z.union([
  z.object({ message: z.string().trim().min(1).max(TURN_MAX_CHARS) }).strict(),
  z.object({ continue: z.literal(true) }).strict(),
  z.object({ edit: z.object({ field: z.enum(PATCH_FIELDS as unknown as [PatchField, ...PatchField[]]), value: z.union([text, list]) }).strict().refine((e) => editValue(e.field, e.value), "value kind does not match field") }).strict(),
  z.object({ action: z.enum(["confirm_site", "reject_site", "skip"]) }).strict(),
  /** C4: the founder picks the business class from the chips. Only the three known classes; the store refuses anything else too. */
  z.object({ action: z.literal("confirm_class"), class: z.enum(CLASS_CHOICES) }).strict(),
]);
export type TurnInput = z.infer<typeof TurnInputSchema>;

export type Chip = { id: string; label: string; send: TurnInput };

/** tokenCeiling: input plus output tokens per onboarding (streamed replies estimated). Set from the brick 3 eval: the largest of 10 scripted onboardings used about 16k. */
export const ONBOARDING_LIMITS = { softTurns: 12, hardTurns: 20, maxMessageChars: TURN_MAX_CHARS, historyForPrompt: 3, tokenCeiling: 40_000 } as const;

export const RecordSchema = z.object({
  projectId: z.string().min(1),
  threadId: z.string().min(1),
  rev: z.number().int().min(0),
  status: z.enum(["active", "finalized"]),
  turns: z.number().int().min(0),
  inputTokens: z.number().int().min(0),
  outputTokens: z.number().int().min(0),
  asked: z.record(z.string(), z.number().int().min(0)),
  offTopic: z.number().int().min(0),
  fallbacks: z.number().int().min(0),
  injectionBlocks: z.number().int().min(0),
  inventedAttempts: z.number().int().min(0),
  siteRead: z.boolean(),
  siteConfirmAsked: z.boolean(),
  linkAsked: z.boolean(),
  continueOffered: z.boolean(),
  /** C4: the class question was asked once in the flow. Optional so records saved before C4 still parse. */
  classConfirmAsked: z.boolean().optional(),
  /** C4: a finish was held back for the class, so confirming it finishes the onboarding. */
  classGate: z.boolean().optional(),
  /** What the Guide last asked, so a returning founder gets the same chips back. */
  lastPlan: z.object({ action: z.enum(["finalize", "askLink", "hardCap", "confirmSite", "ask", "offerContinue", "confirmClass"]), field: z.enum(ASK_ORDER as unknown as [AskField, ...AskField[]]).optional() }).optional(),
  finalBriefVersion: z.number().int().optional(),
});
export type OnboardingRecord = z.infer<typeof RecordSchema>;

/** `gate` (C4) marks a confirmClass that stands in for a finish the class held back. */
const planExtras = { preface: z.enum(["redirect", "question"]).optional(), template: z.boolean().optional(), gate: z.boolean().optional() };
/** "ask" always names a field; every other action never does. */
export const PlanSchema = z.union([
  z.object({ action: z.literal("ask"), field: z.enum(ASK_ORDER as unknown as [AskField, ...AskField[]]), ...planExtras }),
  z.object({ action: z.enum(["finalize", "askLink", "hardCap", "confirmSite", "offerContinue", "confirmClass"]), ...planExtras }),
]);
export type Plan = z.infer<typeof PlanSchema>;
export const planField = (p: Plan): AskField | undefined => (p.action === "ask" ? p.field : undefined);

export function newRecord(projectId: string, threadId: string): OnboardingRecord {
  return { projectId, threadId, rev: 0, status: "active", turns: 0, inputTokens: 0, outputTokens: 0, asked: {}, offTopic: 0, fallbacks: 0, injectionBlocks: 0, inventedAttempts: 0, siteRead: false, siteConfirmAsked: false, linkAsked: false, continueOffered: false };
}

export const threadIdFor = (projectId: string) => `onb_${projectId}`;
