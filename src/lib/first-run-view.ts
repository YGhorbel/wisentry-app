import { z } from "zod";

/**
 * The first run's status view (A3), as the agents server sends it and the onboarding panel reads it.
 * Strict: only the status and fixed step codes pass, so no free text from upstream can reach the page.
 * Shared by the gateway (checks the upstream body) and the panel (checks the gateway body).
 */
const Step = z.object({ state: z.enum(["done", "skipped", "failed"]), code: z.string().max(40).regex(/^[a-z_]+$/).optional() }).strict();
export const FIRST_RUN_STEP_NAMES = ["seed", "crawl", "gsc"] as const;
export const FirstRunViewSchema = z.object({
  status: z.enum(["not_started", "running", "done", "failed"]),
  steps: z.object({ seed: Step.optional(), crawl: Step.optional(), gsc: Step.optional() }).strict().optional(),
  code: z.literal("stale").optional(),
  startedAt: z.string().max(40).optional(),
  finishedAt: z.string().max(40).optional(),
}).strict();
export type FirstRunView = z.infer<typeof FirstRunViewSchema>;
export type FirstRunStep = z.infer<typeof Step>;
