import { getToolName, isToolUIPart, type UIMessage } from "ai";
import { z } from "zod";
import type { AnswerKind } from "@/components/studio/AnswerStates";
import { WIDGET_REGISTRY, type WidgetId } from "@/lib/dashboard/widget-registry";
import { requestResultOf, type RequestResult } from "@/lib/studio/ask-state";
import { AnswerDataSchema, ChatAnswerProgressPartSchema, type AnswerData, type AnswerProgressStep } from "@/lib/studio/chat-answer";
import { ResultCardSchema, VisualisePartSchema, type PlaygroundMessage, type ResultCard, type VisualisePart } from "@/lib/studio/types";

/**
 * The founder chat's message shape (founder chat step 4). Tool id `visualise` (the v0 ask route's one tool) and one data part,
 * `data-answer-state`, for every answer the browser decides itself (not in class, a refused question, a failed request). It carries a
 * state kind and widget ids only, never text, so nothing a model wrote can reach the screen through it (#158 D8.6).
 */
export type StudioMetadata = {
  /** A chip's intent id: sent instead of the text (`toAskBody`). */
  intentId?: string;
  /** A seeded sample message: its fixed text and result cards. Assistant text parts are never rendered, so the seed text lives here. */
  seed?: { text: string; claimIds: string[]; resultCards: ResultCard[] };
};
export type StudioDataParts = {
  "answer-state": { kind: AnswerKind; suggestions?: string[] }; // suggestions are widget ids
  /** Founder chat step 5: the Verifier's whole answer, sent once. Checked by `answerDataOf` before anything renders. */
  answer: AnswerData;
  /** Founder chat step 5: a step id while the answer is built. The line shown is fixed copy. */
  "answer-progress": { step: AnswerProgressStep };
};
export type StudioTools = { visualise: { input: VisualisePart["input"]; output: VisualisePart["output"] } };
export type StudioUIMessage = UIMessage<StudioMetadata, StudioDataParts, StudioTools>;
export type StudioPart = StudioUIMessage["parts"][number];

const SeedSchema = z.object({ text: z.string().min(1), claimIds: z.array(z.string()), resultCards: z.array(ResultCardSchema) });

/** `VisualisePartSchema.safeParse` on a finished `tool-visualise` part. null for any other part, or one that fails the schema. */
export function visualisePartOf(p: StudioPart): VisualisePart | null {
  if (p.type !== "tool-visualise" || p.state !== "output-available") return null;
  const parsed = VisualisePartSchema.safeParse(p);
  return parsed.success ? parsed.data : null;
}

/** A finished `tool-visualise` part that fails the schema: shown as the bad_data state, never drawn. */
export const isBadVisualise = (p: StudioPart) => p.type === "tool-visualise" && p.state === "output-available" && !visualisePartOf(p);

/** A tool call waiting for the founder's yes or no. The approval id and tool name only: never the input or the request reason. */
export function approvalOf(p: StudioPart): { id: string; toolName: string } | null {
  if (!isToolUIPart(p) || p.state !== "approval-requested") return null;
  return { id: p.approval.id, toolName: getToolName(p) };
}

/** Tool name only. Never returns errorText. */
export function toolErrorOf(p: StudioPart): { toolName: string } | null {
  if (!isToolUIPart(p) || p.state !== "output-error") return null;
  return { toolName: getToolName(p) };
}

/** Q3 (#265): a finished `request_capability` call as one fixed result. An error or a malformed output fails closed. */
export function requestPartOf(p: StudioPart): RequestResult | null {
  if (!isToolUIPart(p) || getToolName(p) !== "request_capability") return null;
  if (p.state === "output-error") return "failed";
  return p.state === "output-available" ? requestResultOf(p.output) : null;
}

/** A `data-answer-state` part's kind and its suggestions, keeping only real widget ids. */
export function answerStateOf(p: StudioPart): { kind: AnswerKind; suggestions: WidgetId[] } | null {
  if (p.type !== "data-answer-state") return null;
  const ids = (p.data.suggestions ?? []).filter((id): id is WidgetId => Object.hasOwn(WIDGET_REGISTRY, id));
  return { kind: p.data.kind, suggestions: ids };
}

/** A `data-answer` part's data, checked strictly. "bad" when it fails the schema: shown as a failed step, none of its text. */
export function answerDataOf(p: StudioPart): AnswerData | "bad" | null {
  if (p.type !== "data-answer") return null;
  const parsed = AnswerDataSchema.safeParse(p.data);
  return parsed.success ? parsed.data : "bad";
}

/** A `data-answer-progress` part's step, or null for any other part or an unknown step. */
export function progressOf(p: StudioPart): AnswerProgressStep | null {
  if (p.type !== "data-answer-progress") return null;
  const parsed = ChatAnswerProgressPartSchema.shape.data.safeParse(p.data);
  return parsed.success ? parsed.data.step : null;
}

/** The seed of a sample message, checked. */
export function seedOf(m: StudioUIMessage): StudioMetadata["seed"] | null {
  const parsed = SeedSchema.safeParse(m.metadata?.seed);
  return parsed.success ? parsed.data : null;
}

/** The plain text of a user turn (its text parts, joined). */
export const userTextOf = (m: StudioUIMessage | undefined): string =>
  m?.role === "user" ? m.parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("\n").trim() : "";

/** Seed history: role "agent" becomes "assistant". User text is a text part; agent text, claim ids and result cards go in metadata. */
export function fromPlaygroundMessages(ms: readonly PlaygroundMessage[]): StudioUIMessage[] {
  return ms.map((m) =>
    m.role === "user"
      ? { id: m.id, role: "user", parts: [{ type: "text", text: m.text }] }
      : { id: m.id, role: "assistant", metadata: { seed: { text: m.text, claimIds: m.claimIds, resultCards: m.resultCards } }, parts: [] },
  );
}

/** A local answer: one assistant message holding one `data-answer-state` part. No request is made for it. */
export function answerStateMessage(id: string, kind: AnswerKind, suggestions: readonly WidgetId[] = []): StudioUIMessage {
  return { id, role: "assistant", parts: [{ type: "data-answer-state", data: { kind, suggestions: [...suggestions] } }] };
}
