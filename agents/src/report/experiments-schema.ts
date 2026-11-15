import { z } from "zod";
import { CLAIM_ID_RE } from "../ledger/schema";
import { randomSuffix } from "../listener/post";

/**
 * Contracts for experiments (I18, brick 10). The model picks a change, a channel, a metric and an audience claim; the decision rule is made by code from
 * a table, so no number in an experiment is written by a model. A basis is an observed sentence: it is checked and judged like any report sentence.
 */
export const EXPERIMENT_ID_RE = /^exp_[a-z0-9]{20}$/;
export const newExperimentId = (): string => `exp_${randomSuffix()}`;
export const MAX_EXPERIMENTS = 3;
/** The same shape as a report sentence. Defined here because schema.ts imports this file (a cycle otherwise). */
const BasisSchema = z.object({
  id: z.string().regex(/^snt_[a-z0-9]{20}$/), text: z.string().min(1).max(300),
  claimIds: z.array(z.string().regex(CLAIM_ID_RE)).min(1).max(5),
}).strict();
export const MAX_CHANGE_CHARS = 160;

export const CHANNELS = ["landing_page", "onboarding", "email", "community_post", "search_ad", "social_ad", "content"] as const;
export const METRICS = ["signup_rate", "click_through_rate", "reply_rate", "activation_rate", "retention_7d", "waitlist_joins"] as const;
export type Channel = (typeof CHANNELS)[number];
export type Metric = (typeof METRICS)[number];

/** Which metrics make sense on which channel. A pair outside this table is dropped. */
export const CHANNEL_METRICS: Record<Channel, Metric[]> = {
  landing_page: ["signup_rate", "click_through_rate", "waitlist_joins"],
  onboarding: ["activation_rate", "retention_7d", "signup_rate"],
  email: ["click_through_rate", "reply_rate", "activation_rate"],
  community_post: ["click_through_rate", "reply_rate", "waitlist_joins"],
  search_ad: ["click_through_rate", "signup_rate"],
  social_ad: ["click_through_rate", "signup_rate", "waitlist_joins"],
  content: ["click_through_rate", "signup_rate", "waitlist_joins"],
};

/** Starting defaults for the decision rule, labelled as defaults wherever they are shown. */
export const DECISION_RULES: Record<Metric, { minPerArm: number; maxDays: number; minRelativeLiftPct: number; unit: string; label: string }> = {
  signup_rate: { minPerArm: 300, maxDays: 14, minRelativeLiftPct: 20, unit: "visitors", label: "signup rate" },
  click_through_rate: { minPerArm: 1000, maxDays: 7, minRelativeLiftPct: 15, unit: "impressions", label: "click-through rate" },
  reply_rate: { minPerArm: 100, maxDays: 14, minRelativeLiftPct: 25, unit: "messages sent", label: "reply rate" },
  activation_rate: { minPerArm: 200, maxDays: 14, minRelativeLiftPct: 15, unit: "new users", label: "activation rate" },
  retention_7d: { minPerArm: 200, maxDays: 21, minRelativeLiftPct: 10, unit: "new users", label: "retention after one week" },
  waitlist_joins: { minPerArm: 300, maxDays: 14, minRelativeLiftPct: 20, unit: "visitors", label: "waitlist join rate" },
};

export const DecisionRuleSchema = z.object({
  metric: z.enum(METRICS), direction: z.literal("increase"),
  minPerArm: z.number().int().min(1), maxDays: z.number().int().min(1), minRelativeLiftPct: z.number().min(1),
  unit: z.string().max(40), source: z.literal("default"), text: z.string().max(300),
}).strict();
export type DecisionRule = z.infer<typeof DecisionRuleSchema>;

export const ExperimentSchema = z.object({
  id: z.string().regex(EXPERIMENT_ID_RE),
  hypothesis: z.object({ change: z.string().min(1).max(MAX_CHANGE_CHARS), basis: BasisSchema }).strict(),
  audienceClaimId: z.string().regex(CLAIM_ID_RE),
  channel: z.enum(CHANNELS), metric: z.enum(METRICS),
  decisionRule: DecisionRuleSchema,
  /** Basis claims plus the audience claim, made by code. */
  claimIds: z.array(z.string().regex(CLAIM_ID_RE)).min(1).max(6),
}).strict();
export type Experiment = z.infer<typeof ExperimentSchema>;

/** Lenient on purpose (V3-d item 98): unknown keys are dropped, channel and metric stay strings so one bad value drops one experiment, not the answer. */
export const ExperimentAnswerSchema = z.object({
  experiments: z.array(z.object({
    change: z.string().max(1000),
    basis: z.object({ text: z.string().max(1000), claimIds: z.array(z.string().max(60)).max(20) }),
    audienceClaimId: z.string().max(60),
    channel: z.string().max(60), metric: z.string().max(60),
  })).max(10),
});
export type ExperimentDraft = z.infer<typeof ExperimentAnswerSchema>["experiments"][number];
