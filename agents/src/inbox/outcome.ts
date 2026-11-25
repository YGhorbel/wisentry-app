import { z } from "zod";
import { GapTopic, GapTypeStandIn } from "../chat/context";
import { CAPABILITY_OUTCOMES } from "./schema";
import type { OutcomeStore } from "./store";

/**
 * Q3 (#265): Wisentry sets one outcome enum per bucket of open capability requests, across projects. The bucket is a topic (a closed
 * enum) and the gap type, never text, a widget group, a project id or a founder id. Q3b (arch F3 to F5): the store refuses a bucket
 * under OUTCOME_MIN_OWNERS distinct, non-internal owners and only counts and changes items made before today's 00:00 UTC; the reply is
 * a fixed enum and never a count. Admin only: there is no HTTP route yet. Nothing here logs.
 */
export const OutcomeInput = z.strictObject({
  bucket: z.strictObject({ topicId: GapTopic, gapType: GapTypeStandIn }),
  outcome: z.enum(CAPABILITY_OUTCOMES),
});
export type OutcomeInput = z.infer<typeof OutcomeInput>;

export type OutcomeResult = { ok: true; result: "applied" } | { ok: false; error: "bad_input" | "too_few_owners" };

export async function setCapabilityOutcome(deps: { outcomes: OutcomeStore; clock: () => Date }, input: unknown): Promise<OutcomeResult> {
  const p = OutcomeInput.safeParse(input);
  if (!p.success) return { ok: false, error: "bad_input" };
  const r = await deps.outcomes.setOutcomeForBucket(p.data.bucket, p.data.outcome, deps.clock());
  return r === "applied" ? { ok: true, result: "applied" } : { ok: false, error: "too_few_owners" };
}
