import { z } from "zod";
import { MissInputSchema } from "../capability/schema";
import { GapTopicStandIn, GapTypeStandIn } from "../chat/context";
import { CAPABILITY_OUTCOMES } from "./schema";
import type { OutcomeStore } from "./store";

/**
 * Q3 (#265): Wisentry sets one outcome enum per bucket of open capability requests, across projects. The input is a bucket of ids and
 * enums plus the outcome, never text, a project id or a founder id; the reply is a count only. Admin only: there is no HTTP route yet,
 * because the team read path (which buckets the team may see) is still open. Nothing here logs.
 */
export const OutcomeInput = z.strictObject({
  bucket: z.strictObject({
    topicId: GapTopicStandIn,
    gapType: GapTypeStandIn,
    widgetGroup: MissInputSchema.shape.widgetGroup,
  }),
  outcome: z.enum(CAPABILITY_OUTCOMES),
});
export type OutcomeInput = z.infer<typeof OutcomeInput>;

export type OutcomeResult = { ok: true; updated: number } | { ok: false; error: "bad_input" };

export async function setCapabilityOutcome(deps: { outcomes: OutcomeStore; clock: () => Date }, input: unknown): Promise<OutcomeResult> {
  const p = OutcomeInput.safeParse(input);
  if (!p.success) return { ok: false, error: "bad_input" };
  const updated = await deps.outcomes.setOutcomeForBucket(p.data.bucket, p.data.outcome, deps.clock());
  return { ok: true, updated };
}
