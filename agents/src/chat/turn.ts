import type { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { z } from "zod";
import { logFailure } from "../brief/log";
import { InsightAnswerSchema } from "../insights/schema";
import { LEDGER_PROJECT_KEY } from "../ledger/guard";
import type { Judge } from "../ledger/judge";
import type { Claim, ClaimInput } from "../ledger/schema";
import type { LedgerStore } from "../ledger/store";
import { verifyClaims } from "../ledger/verify";
import { createChatBudgetMeter, DEFAULT_CHAT_BUDGET, type ChatBudget, type ChatBudgetLimit, type ChatBudgetMeter } from "./budget";
import { CHAT_ASK_KEY, CHAT_RUN_KEY, ChatAskSchema, ChatRunId } from "./context";
import {
  INPUT_DETECTOR_UNAVAILABLE, INPUT_INJECTION, TOOL_RESULT_DETECTOR_UNAVAILABLE, TOOL_RESULT_INJECTION, type ScanVerdict,
} from "./guards";
import { wrapPageData } from "./tool-data";

/**
 * Founder chat step 8a: one chat turn. Validate the input, scan any page text with the strict detector, run the agent (whose
 * input processors scan the founder's message and whose output processor scans every tool result), then send every claim the
 * model wrote through the Verifier. Only verified and downgraded claims come back; nothing unsupported reaches the founder.
 * Results and logs carry ids, enums and counts only: never the message, the page, the answer text or an error message.
 */
export const CHAT_MESSAGE_MAX = 2_000;
export const CHAT_PAGE_MAX = 100_000;

export const ChatTurnInputSchema = z.strictObject({
  projectId: z.string().min(1).max(200),
  runId: ChatRunId,
  message: z.string().trim().min(1).max(CHAT_MESSAGE_MAX),
  ask: ChatAskSchema.optional(),
  page: z.string().max(CHAT_PAGE_MAX).optional(),
});
export type ChatTurnInput = z.infer<typeof ChatTurnInputSchema>;

export const CHAT_BLOCK_REASONS = [
  INPUT_INJECTION, INPUT_DETECTOR_UNAVAILABLE, "page_injection", "page_detector_unavailable",
  TOOL_RESULT_INJECTION, TOOL_RESULT_DETECTOR_UNAVAILABLE, "guard",
] as const;
export type ChatBlockReason = (typeof CHAT_BLOCK_REASONS)[number];

/** A claim as the founder sees it: the verified fields, without the judge's own wording. */
export type ChatClaim = Pick<Claim, "id" | "text" | "claimType" | "evidenceIds" | "strength" | "kind" | "status" | "caveats">;
export type ChatGap = { index?: number; claimId?: string; reason: string };

export type ChatTurnResult =
  | { kind: "answer"; claims: ChatClaim[]; gaps: ChatGap[] }
  | { kind: "no_answer"; reason: "answer_fallback" }
  /** The turn ran out of its budget (step 8b): an honest gap naming which limit, never an error. */
  | { kind: "no_answer"; reason: "budget"; limit: ChatBudgetLimit }
  | { kind: "blocked"; reason: ChatBlockReason }
  | { kind: "awaiting_approval"; runId: string; toolCallId: string; toolName: string }
  | { kind: "invalid_input" }
  | { kind: "error"; step: "generate" | "verify" };

export type ChatTurnDeps = {
  /** The chat agent built from chatAgentConfig (construction and registration land in 8b). */
  agent: Pick<Agent, "generate">;
  /** The strict page scan (createPageScan). */
  pageScan: { scan: (page: string, rc?: RequestContext) => Promise<ScanVerdict> };
  verify: { store: LedgerStore; judge: Judge; now: () => Date };
  signal?: AbortSignal;
  /** The per-turn budget (step 8b); DEFAULT_CHAT_BUDGET when absent. Each turn gets a fresh meter. */
  budget?: ChatBudget;
};

type GenerateResult = {
  object?: unknown;
  usedFallbackValue?: boolean;
  finishReason?: string;
  steps?: readonly unknown[];
  runId?: string;
  suspendPayload?: { toolCallId?: unknown; toolName?: unknown };
  tripwire?: { reason?: string; processorId?: string; metadata?: unknown };
};

const TOOL_RULES: readonly string[] = [TOOL_RESULT_INJECTION, TOOL_RESULT_DETECTOR_UNAVAILABLE];
const INPUT_RULES: readonly string[] = [INPUT_INJECTION, INPUT_DETECTOR_UNAVAILABLE];
const SAFE_ID = /^[A-Za-z0-9_-]{1,120}$/;

/** A tripwire as a fixed reason. Only our own fixed rules are kept; any other reason (which could quote text) becomes `guard`. */
export function blockReason(t: NonNullable<GenerateResult["tripwire"]>): ChatBlockReason {
  const meta = (t.metadata as { rule?: unknown } | undefined)?.rule;
  const rule = typeof meta === "string" ? meta : t.reason;
  if (t.processorId === "chat-tool-result-scan" && rule && TOOL_RULES.includes(rule)) return rule as ChatBlockReason;
  if (t.processorId === "prompt-injection-detector" && rule && INPUT_RULES.includes(rule)) return rule as ChatBlockReason;
  return "guard";
}

function contextFor(input: ChatTurnInput): RequestContext {
  const rc = new RequestContext();
  rc.set(LEDGER_PROJECT_KEY, input.projectId);
  rc.set(CHAT_RUN_KEY, input.runId);
  if (input.ask) rc.set(CHAT_ASK_KEY, input.ask);
  return rc;
}

const toChatClaim = (c: Claim): ChatClaim => ({
  id: c.id, text: c.text, claimType: c.claimType, evidenceIds: c.evidenceIds, strength: c.strength, kind: c.kind, status: c.status, caveats: c.caveats,
});

export async function runChatTurn(raw: unknown, deps: ChatTurnDeps): Promise<ChatTurnResult> {
  const parsedInput = ChatTurnInputSchema.safeParse(raw);
  if (!parsedInput.success) return { kind: "invalid_input" };
  const input = parsedInput.data;
  const requestContext = contextFor(input);

  if (input.page !== undefined && input.page.trim()) {
    const verdict = await deps.pageScan.scan(input.page, requestContext);
    if (verdict !== "clean") return { kind: "blocked", reason: verdict === "injection" ? "page_injection" : "page_detector_unavailable" };
  }

  let meter: ChatBudgetMeter;
  try {
    meter = createChatBudgetMeter(deps.budget ?? DEFAULT_CHAT_BUDGET);
  } catch (e) {
    logFailure("chat.budget_config", e);
    return { kind: "error", step: "generate" };
  }

  let res: GenerateResult;
  try {
    res = (await deps.agent.generate(input.message, {
      requestContext,
      ...(input.page?.trim() ? { system: wrapPageData(input.page) } : {}),
      ...(deps.signal ? { abortSignal: deps.signal } : {}),
      maxSteps: meter.maxSteps,
      stopWhen: meter.stopWhen as never,
      hooks: meter.hooks,
      structuredOutput: { schema: InsightAnswerSchema, jsonPromptInjection: true, errorStrategy: "fallback", fallbackValue: { claims: [] } },
    })) as unknown as GenerateResult;
  } catch (e) {
    logFailure("chat.generate", e);
    return { kind: "error", step: "generate" };
  }

  if (res.tripwire) return { kind: "blocked", reason: blockReason(res.tripwire) };
  if (res.finishReason === "suspended") {
    const p = res.suspendPayload ?? {};
    const ids = [res.runId, p.toolCallId, p.toolName];
    if (ids.every((v) => typeof v === "string" && SAFE_ID.test(v))) {
      return { kind: "awaiting_approval", runId: res.runId!, toolCallId: p.toolCallId as string, toolName: p.toolName as string };
    }
    logFailure("chat.suspended", new Error("unexpected suspend payload"));
    return { kind: "error", step: "generate" };
  }

  const limit = meter.exhausted(res);
  if (limit) {
    console.warn(JSON.stringify({ level: "warn", step: "chat.budget", limit }));
    return { kind: "no_answer", reason: "budget", limit };
  }

  const answer = InsightAnswerSchema.safeParse(res.object);
  if (res.usedFallbackValue || !answer.success) {
    console.warn(JSON.stringify({ level: "warn", step: "chat.answer_fallback" }));
    return { kind: "no_answer", reason: "answer_fallback" };
  }
  if (answer.data.claims.length === 0) return { kind: "answer", claims: [], gaps: [] };

  const claims: ClaimInput[] = answer.data.claims.map((c) => ({ ...c }));
  try {
    const out = await verifyClaims({ projectId: input.projectId, runId: input.runId, claims }, { ...deps.verify, signal: deps.signal });
    const kept = out.claims.filter((c) => c.status === "verified" || c.status === "downgraded");
    const gaps = out.gaps.map((g) => ({ ...(g.index !== undefined ? { index: g.index } : {}), ...(g.claimId ? { claimId: g.claimId } : {}), reason: g.reason }));
    return { kind: "answer", claims: kept.map(toChatClaim), gaps };
  } catch (e) {
    logFailure("chat.verify", e);
    return { kind: "error", step: "verify" };
  }
}
