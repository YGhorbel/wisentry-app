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
  code: z.enum(["stale", "no_class"]).optional(),
  startedAt: z.string().max(40).optional(),
  finishedAt: z.string().max(40).optional(),
  packRef: z.string().regex(PACK_REF_RE).optional(),
}).strict();
export type FirstRunView = z.infer<typeof FirstRunViewSchema>;
export type FirstRunPackClass = "b2c" | "b2b" | "b2b2c";
/** The class of a checked pack ref (`b2b@1` gives `b2b`). The version stays internal. */
export const packClassOf = (ref: string): FirstRunPackClass => ref.split("@")[0] as FirstRunPackClass;
export type FirstRunStep = z.infer<typeof Step>;
