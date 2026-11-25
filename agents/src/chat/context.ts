import { z } from "zod";
import { MISS_REASONS, MissInputSchema } from "../capability/schema";

/**
 * Founder chat steps 7 and 8: the request-context keys the chat route sets, never the model. The route validates the gap the founder
 * clicked and puts it under CHAT_ASK_KEY; it creates the run id (a tool context has no runId) and puts it under CHAT_RUN_KEY.
 * Ids and enums only (founder answer Q3): no ask text, no answer text, no user id.
 */
export const CHAT_ASK_KEY = "chat.ask" as const;
export const CHAT_RUN_KEY = "chat.runId" as const;

/** Stand-in until step 5 lands `GapTopic` (answer/schema.ts); then this becomes that schema. */
export const GapTopicStandIn = z.string().regex(/^[a-z0-9_-]{1,40}$/);
/** Stand-in until step 5 lands `AnswerGapSchema.shape.kind`. */
export const GapTypeStandIn = z.literal("not_known_yet");

export const ChatAskSchema = z.strictObject({
  topicId: GapTopicStandIn,
  gapType: GapTypeStandIn,
  widgetGroup: MissInputSchema.shape.widgetGroup,
  closestWidgetId: MissInputSchema.shape.closestWidgetId,
  reason: z.enum(MISS_REASONS),
});
export type ChatAsk = z.infer<typeof ChatAskSchema>;

/** A run id the route created: short, no spaces, no text. */
export const ChatRunId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);
