/**
 * "Run now" on /studio/runs (A7): the shapes of the agents route POST /visibility/run (agents/src/visibility/run-route.ts; the packages share no code).
 * Strict, so a stray field (prompt or answer text, a key) fails the whole body. The quote holds counts, target ids and dollars only.
 */
import { z } from "zod";

const TargetId = z.string().regex(/^[a-z0-9][a-z0-9_:-]{0,39}$/);
export const RunNowQuoteSchema = z.strictObject({
  usd: z.number().finite().nonnegative(),
  jobs: z.number().int().nonnegative(),
  targets: z.array(TargetId).max(20),
  maxUsdRun: z.number().finite().nonnegative(),
  runType: z.enum(["dev", "internal_test", "customer"]),
  skipped: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/), z.number().int().nonnegative()),
});
export type RunNowQuote = z.infer<typeof RunNowQuoteSchema>;
export const RunNowAnswerSchema = z.strictObject({ started: z.boolean(), quote: RunNowQuoteSchema });
export type RunNowAnswer = z.infer<typeof RunNowAnswerSchema>;

/** The agents route's planRun refusals, plus `not_dev` (the gateway's own: the run would not use the dev stub engines). */
export const RUN_NOW_REFUSALS = ["paused", "no_engines", "no_prompts", "no_brand", "over_quote", "monthly_cap", "not_dev"] as const;
export type RunNowRefusal = (typeof RUN_NOW_REFUSALS)[number];
export const RunNowRefusalSchema = z.strictObject({ error: z.enum(RUN_NOW_REFUSALS), quote: RunNowQuoteSchema.optional() });
