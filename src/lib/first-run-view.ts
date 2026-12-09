import { z } from "zod";

/**
 * The first run's status view (A3), as the agents server sends it and the onboarding panel reads it.
 * Strict: only the status, fixed step codes and a pack ref in its fixed format pass, so no free text from upstream can reach the page.
 * Shared by the gateway (checks the upstream body) and the panel (checks the gateway body).
 */
const Step = z.object({ state: z.enum(["done", "skipped", "failed"]), code: z.string().max(40).regex(/^[a-z_]+$/).optional() }).strict();
export const FIRST_RUN_STEP_NAMES = ["seed", "crawl", "gsc"] as const;
/** The class pack the run started under, as agents/src/registry/classes PACK_REF_RE (and migration 0045) define it. */
const PACK_REF_RE = /^(b2c|b2b|b2b2c)@[1-9][0-9]{0,5}$/;
export const FirstRunViewSchema = z.object({
  status: z.enum(["not_started", "running", "done", "failed"]),
  steps: z.object({ seed: Step.optional(), crawl: Step.optional(), gsc: Step.optional() }).strict().optional(),
  /**
   * Every failed view (a step failed, or code stale) is retryable: {retry: true} claims the run again on the agents side.
   * stale: a run left running past FIRST_RUN_STALE_MS (status failed); no_class: no business class yet; class_set: the class is saved but the run did not start (retry);
   * consent_required: the owner has not accepted the current terms, so nothing can start until they do (comes before the other two).
   */
  code: z.enum(["stale", "no_class", "class_set", "consent_required"]).optional(),
  startedAt: z.string().max(40).optional(),
  finishedAt: z.string().max(40).optional(),
  packRef: z.string().regex(PACK_REF_RE).optional(),
}).strict();
export type FirstRunView = z.infer<typeof FirstRunViewSchema>;
export type FirstRunPackClass = "b2c" | "b2b" | "b2b2c";
/** The class of a checked pack ref (`b2b@1` gives `b2b`). The version stays internal. */
export const packClassOf = (ref: string): FirstRunPackClass => ref.split("@")[0] as FirstRunPackClass;
export type FirstRunStep = z.infer<typeof Step>;

/** A3 x C4: the class the founder picks on the first-run panel after onboarding (POST /api/projects/first-run/class). */
export const FIRST_RUN_CLASSES = ["b2c", "b2b", "b2b2c"] as const;
/** {class} confirms a pick; {retry: true} starts a run whose class is already saved (class_set), or a failed or stale run, and writes no class. */
export const FirstRunClassBodySchema = z.union([z.object({ class: z.enum(FIRST_RUN_CLASSES) }).strict(), z.object({ retry: z.literal(true) }).strict()]);
/** What the confirm returns: the kick's outcome and the next view, or a class change that waits for approval in the inbox. */
export const FirstRunClassResultSchema = z.union([
  z.object({ outcome: z.enum(["started", "already", "no_class"]), view: FirstRunViewSchema }).strict(),
  z.object({ outcome: z.literal("change_requested") }).strict(),
]);
export type FirstRunClassResult = z.infer<typeof FirstRunClassResultSchema>;
/** The 409 refusal codes of the agents route; the panel also reads the 403 consent_required, which carries the consent version. */
export const FIRST_RUN_CLASS_REFUSALS = ["onboarding", "busy", "not_allowed", "daily_limit"] as const;
export const FirstRunClassRefusalSchema = z.object({ error: z.enum([...FIRST_RUN_CLASS_REFUSALS, "consent_required"]), version: z.string().max(40).optional() }).strict();
export type FirstRunClassRefusal = z.infer<typeof FirstRunClassRefusalSchema>["error"];
