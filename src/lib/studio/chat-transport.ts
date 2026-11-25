import { DefaultChatTransport } from "ai";
import { AskBodySchema, type AskBody } from "@/lib/studio/types";
import { userTextOf, type StudioUIMessage } from "./chat-parts";

export const STUDIO_ASK_ROUTE = "/api/studio/ask";
type Range = 7 | 30 | 90;
const isRange = (v: unknown): v is Range => v === 7 || v === 30 || v === 90;

/** No sendable turn: the playground answers this as bad_input before any request, so reaching the transport is a bug, not a 400. */
export class UnsendableTurnError extends Error {
  constructor() {
    super("unsendable turn");
    this.name = "UnsendableTurnError";
  }
}

/**
 * Last user turn only: its text part, or the intent id the chip put in message metadata. null when nothing is sendable, including
 * a turn the route would refuse (checked with the route's own `AskBodySchema`). History never leaves the browser.
 */
export function toAskBody(last: StudioUIMessage | undefined, range?: Range): AskBody | null {
  if (!last || last.role !== "user") return null;
  const intentId = last.metadata?.intentId;
  const text = userTextOf(last);
  const body = intentId ? { intentId } : text ? { text } : null;
  if (!body) return null;
  const parsed = AskBodySchema.safeParse(range ? { ...body, range } : body);
  return parsed.success ? parsed.data : null;
}

/** `useChat` transport for the ask route: the question goes in the POST body (never the URL), one turn per request. */
export function studioTransport(api = STUDIO_ASK_ROUTE): DefaultChatTransport<StudioUIMessage> {
  return new DefaultChatTransport<StudioUIMessage>({
    api,
    prepareSendMessagesRequest: ({ messages, body }) => {
      const range = (body as { range?: unknown } | undefined)?.range;
      const ask = toAskBody(messages.at(-1), isRange(range) ? range : undefined);
      if (!ask) throw new UnsendableTurnError();
      return { body: ask };
    },
  });
}
