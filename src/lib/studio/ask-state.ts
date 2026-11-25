import { z } from "zod";
import type { InboxItem, InboxOutcome } from "@/lib/dashboard/inbox";

/**
 * Q3 (#265): what the founder sees after asking the team to add something. The team never replies in the chat; the only follow-up is
 * the request's inbox status and an outcome enum set by Wisentry. Every line here is fixed copy: no id, detail value or typed text is
 * ever rendered. The item id from the tool output only proves the request exists; links always go to the inbox page itself.
 */
export const INBOX_HREF = "/studio/inbox";

/** Web mirror of the agents' `RequestCapabilityOutput` (agents/src/chat/request-capability.ts). */
const ITEM_ID = z.string().regex(/^inb_[a-z0-9]{20}$/);
const RequestCapabilityOutputSchema = z.discriminatedUnion("status", [
  z.strictObject({ status: z.literal("created"), itemId: ITEM_ID }),
  z.strictObject({ status: z.literal("already_open"), itemId: ITEM_ID }),
  z.strictObject({ status: z.literal("mismatch") }),
  z.strictObject({ status: z.literal("no_project") }),
]);

export type RequestResult = "created" | "already_open" | "failed";

/** The tool's output as one of three results. Anything that fails the schema fails closed. */
export function requestResultOf(output: unknown): RequestResult {
  const p = RequestCapabilityOutputSchema.safeParse(output);
  if (!p.success) return "failed";
  return p.data.status === "created" || p.data.status === "already_open" ? p.data.status : "failed";
}

export const REQUEST_COPY: Record<RequestResult, { line: string; link?: string }> = {
  created: { line: "Sent. You can follow it in your inbox.", link: "Open your inbox" },
  already_open: { line: "Already asked. Nothing new was sent.", link: "See it in your inbox" },
  failed: { line: "That request did not go through. Nothing was sent." },
};

/** The gap row's state for one topic and gap type. */
export type AskState = "idle" | "asked" | "seen" | "not_planned" | "added";

/** Fixed lines per state. `idle` shows only the button. `button` says whether "Ask the team" is offered. */
export const ASK_STATE_COPY: Record<AskState, { line?: string; link?: string; button: boolean }> = {
  idle: { button: true },
  asked: { line: "Already asked", link: "See it in your inbox", button: false },
  seen: { line: "The team has seen this request", button: false },
  not_planned: { line: "Not planned for now", button: true },
  added: { line: "Added. Ask your question again.", button: false },
};

/**
 * Pure: the newest `capability_request` item whose detail matches the topic and gap type decides the state. A withdrawn, expired, or
 * closed-without-outcome request gives the button back.
 */
export function askStateOf(items: readonly InboxItem[], topicId: string, gapType: string): AskState {
  let newest: InboxItem | undefined;
  for (const i of items) {
    if (i.gate !== "capability_request" || i.detail.topic_id !== topicId || i.detail.gap_type !== gapType) continue;
    if (!newest || Date.parse(i.createdAt) > Date.parse(newest.createdAt)) newest = i;
  }
  if (!newest) return "idle";
  return requestOutcomeOf(newest) ?? (newest.status === "open" ? "asked" : "idle");
}

/** The team's answer on one request, when its status agrees with it: seen stays open, not_planned is cancelled, added is approved. */
export function requestOutcomeOf(item: Pick<InboxItem, "gate" | "status" | "outcome">): InboxOutcome | null {
  if (item.gate !== "capability_request" || !item.outcome) return null;
  const agrees = { seen: "open", not_planned: "cancelled", added: "approved" } as const;
  return item.status === agrees[item.outcome] ? item.outcome : null;
}

/** The inbox card's status badge for a request the team answered. */
export const REQUEST_OUTCOME_BADGE: Record<InboxOutcome, string> = { seen: "Seen", not_planned: "Not planned", added: "Added" };
