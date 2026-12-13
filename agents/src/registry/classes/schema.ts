import { z } from "zod";
import { OBJECTIVES } from "../../onboarding/schema";
import { WIDGETS_DATA, type MirroredWidgetId } from "../widgets-data";

/**
 * C1 of ADR #179 (D2, D3): a business class says who buys (consumers, businesses, businesses that serve consumers). Each class has one typed,
 * versioned pack in this folder. A pack is a filter over the one registry (#158 D2), never a second registry: it can only narrow what the
 * registry and the global rules allow. It has no field for terms, run types, risk, hosts or write access, so it cannot widen them.
 */
export const BUSINESS_CLASSES = ["b2c", "b2b", "b2b2c"] as const;
export type BusinessClass = (typeof BUSINESS_CLASSES)[number];

/**
 * Traits say how a business sells (approved #182 doc text, Q2 and Q3). They change labels and chips only, never policy, and each belongs to
 * one class: marketplace is a b2b2c trait (Q2), e-commerce and local are b2c traits, SaaS is the b2b one. Agency has no class yet (the
 * multi-project workspace comes later), so no pack lists it.
 */
export const TRAITS = ["consumer_app", "e_commerce", "local", "saas", "agency", "marketplace"] as const;
export type Trait = (typeof TRAITS)[number];

/** Every workflow id in src, in the order a run plan lists them. tests/registry-classes.test.ts fails when a createWorkflow id is missing. */
export const WORKFLOW_IDS = [
  "onboardingTurn", "briefFromSite", "listenerRun", "insightSegments", "insightObjections", "insightExplore", "reportRun",
  "visibilityRun", "seoCrawlRun", "gscPullRun", "bingPullRun", "pageWatchRun", "monitorRun",
] as const;
export type WorkflowId = (typeof WORKFLOW_IDS)[number];

/** False until brick 11 is unblocked (the #172 checklist and an advisor review). While false, any `read_people_data` entry stops boot. */
export const PEOPLE_DATA_UNBLOCKED = false;

/**
 * Today every quote suspends for the founder (the insights quote step always suspends), so the code default is 0: a pack may only keep it.
 * A higher value would let some quotes run without asking, which removes a global gate.
 */
export const QUOTE_ABOVE_USD_DEFAULT = 0;

/** The observability retention ceiling (privacy/retention.ts, 30 days); a pack's evidence retention may only be shorter. */
const RETENTION_CEILING_DAYS = 30;

const WIDGET_IDS = WIDGETS_DATA.map((w) => w.id) as [MirroredWidgetId, ...MirroredWidgetId[]];
const usd = z.number().finite().min(0);

export const ClassPackSchema = z.strictObject({
  id: z.enum(BUSINESS_CLASSES),
  /** Bumped by a reviewed PR; open runs keep the `pack_ref` they started with (C2, C3). */
  version: z.number().int().positive(),
  traits: z.array(z.enum(TRAITS)),
  /** Registry ids this class may call. Widget entries are not listed here: they come from `widgets.show` as `widget:<id>`. */
  entries: z.strictObject({ allow: z.array(z.string().min(1)) }),
  /** `chips` are Studio intent ids; each must be showable and in `show` (the boot assert checks both). */
  widgets: z.strictObject({ show: z.array(z.enum(WIDGET_IDS)), chips: z.array(z.string().min(1)).max(15) }),
  data: z.strictObject({
    peopleData: z.discriminatedUnion("on", [
      z.strictObject({ on: z.literal(false) }),
      z.strictObject({ on: z.literal(true), lawfulBasis: z.enum(["consent", "contract", "legitimate_interests"]),
        assessmentRef: z.string().min(1), retentionDays: z.number().int().positive() }),
    ]),
    evidenceRetentionDays: z.number().int().positive().max(RETENTION_CEILING_DAYS).optional(),
  }),
  caps: z.strictObject({ dayProjectUsd: usd, monthProjectUsd: usd }),
  plan: z.strictObject({ objectives: z.array(z.enum(OBJECTIVES)).min(1), defaultObjective: z.enum(OBJECTIVES), workflows: z.array(z.enum(WORKFLOW_IDS)).min(1) }),
  approvals: z.strictObject({ quoteAboveUsd: usd, newSource: z.literal("founder"), classChange: z.literal("founder") }),
  /** Label ids only; the copy lives in Next (C5, with a mirror test). Pack data never enters a prompt as free text. */
  labels: z.strictObject({ audienceNoun: z.enum(["customers", "buyers", "partners_and_users"]) }),
});
export type ClassPack = z.infer<typeof ClassPackSchema>;
