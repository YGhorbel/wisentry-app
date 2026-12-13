import { RequestContext } from "@mastra/core/request-context";
import { logFailure } from "../brief/log";
import { LEDGER_PROJECT_KEY } from "../ledger/guard";
import type { Judge } from "../ledger/judge";
import type { ClaimInput, ClaimType } from "../ledger/schema";
import type { LedgerStore } from "../ledger/store";
import { verifyClaims } from "../ledger/verify";
import type { Budget } from "../listener/budget";
import type { InsightAgents } from "./agents";
import { RUN_METER_KEY, budgetedJudge, newMeter, settleSteps } from "./budget-guard";
import { CLASS_TOOLS_KEY } from "./tools";
import { InsightAnswerSchema, confidenceOf, newInsightId, type Gap, type Insight, type InsightMode, type InsightType, type Theme } from "./schema";

/**
 * The shared mode runner: one guarded generation, then every claim through the Verifier. Only verified or downgraded claims become Insights;
 * rejected, unverified and invalid ones become gaps (02 3.1). Nothing from an answer the guard blocked ever reaches the Verifier.
 */
export type ModeDeps = { ledger: LedgerStore; agents: InsightAgents; judge: Judge; clock: () => Date };
export type ModeInput = {
  projectId: string; runId: string; mode: InsightMode; prompt: string; budget: Budget;
  window?: { from: string; to: string }; themes?: Theme[]; signal?: AbortSignal;
  /** C3: the tool ids the project's class pack allows. Set, they become activeTools and the tools' own guard; unset, the agent keeps all. */
  tools?: readonly string[];
};
export type ModeCounts = { drafted: number; shipped: number; verified: number; downgraded: number; rejected: number; unverified: number; invalid: number; wrongType: number; guardBlocked: number; answerFallback: number; answerError: number; budgetRefused: number };
export type ModeResult = { insights: Insight[]; gaps: Gap[]; counts: ModeCounts; stopReason?: "budget" };

/** Which claim types a mode may ship. A draft of another type is a gap, never silently re-typed. */
export const ALLOWED_TYPES: Record<InsightMode, readonly ClaimType[]> = {
  segments: ["segment"], objections: ["objection"], explore: ["demand", "segment", "objection", "competitor"],
};

const zero = (): ModeCounts => ({ drafted: 0, shipped: 0, verified: 0, downgraded: 0, rejected: 0, unverified: 0, invalid: 0, wrongType: 0, guardBlocked: 0, answerFallback: 0, answerError: 0, budgetRefused: 0 });

function themeFor(themes: Theme[] | undefined, evidenceIds: string[]): string | undefined {
  let best: { id: string; n: number } | undefined;
  for (const t of themes ?? []) {
    const n = t.evidenceIds.filter((e) => evidenceIds.includes(e)).length;
    if (n > 0 && (!best || n > best.n)) best = { id: t.id, n };
  }
  return best?.id;
}

export async function runMode(deps: ModeDeps, input: ModeInput): Promise<ModeResult> {
  const { projectId, runId, mode, budget } = input;
  const counts = zero();
  const gaps: Gap[] = [];
  const meter = newMeter(budget);
  const requestContext = new RequestContext();
  requestContext.set(LEDGER_PROJECT_KEY, projectId);
  requestContext.set(RUN_METER_KEY, meter);
  if (input.tools) requestContext.set(CLASS_TOOLS_KEY, new Set(input.tools));

  let res: Awaited<ReturnType<InsightAgents[InsightMode]["generate"]>>;
  try {
    res = await deps.agents[mode].generate(input.prompt, {
      requestContext,
      ...(input.signal ? { abortSignal: input.signal } : {}),
      ...(input.tools ? { activeTools: [...input.tools] } : {}),
      structuredOutput: { schema: InsightAnswerSchema, jsonPromptInjection: true, errorStrategy: "fallback", fallbackValue: { claims: [] } },
    });
  } catch (e) {
    logFailure("insights.generate", e);
    // The step that was in flight was quoted but never paid: charge its estimate so a failing loop is not free.
    if (meter.lastEstimate.inputTokens > 0) budget.spend("model", meter.lastEstimate);
    counts.answerError = 1;
    return { insights: [], gaps: [{ reason: "answer_error" }], counts };
  }
  const usage = res.usage as { inputTokens?: number; outputTokens?: number } | undefined;
  const steps = (res.steps ?? []) as Array<{ usage?: { inputTokens?: number; outputTokens?: number } }>;
  if (steps.length === 0 && meter.counted === 0 && (usage?.inputTokens || usage?.outputTokens)) {
    budget.spend("model", { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 });
  } else {
    settleSteps(meter, steps);
  }

  if (res.tripwire) {
    const budgetStop = (res.tripwire.metadata as { rule?: string } | undefined)?.rule === "budget";
    if (budgetStop) { counts.budgetRefused = 1; return { insights: [], gaps: [{ reason: "budget" }], counts, stopReason: "budget" }; }
    counts.guardBlocked = 1;
    return { insights: [], gaps: [{ reason: "guard_blocked" }], counts };
  }
  const parsed = InsightAnswerSchema.safeParse(res.object);
  if (res.usedFallbackValue || !parsed.success) {
    counts.answerFallback = 1;
    return { insights: [], gaps: [{ reason: "answer_fallback" }], counts };
  }

  const allowed = ALLOWED_TYPES[mode];
  const claims: ClaimInput[] = [];
  counts.drafted = parsed.data.claims.length;
  for (const c of parsed.data.claims) {
    if (!allowed.includes(c.claimType)) { counts.wrongType++; gaps.push({ reason: "wrong_claim_type" }); continue; }
    claims.push({ ...c, ...(input.window ? { window: input.window } : {}) });
  }
  if (claims.length === 0) return { insights: [], gaps, counts };

  const judge = budgetedJudge(deps.judge, budget);
  const verified = await verifyClaims({ projectId, runId, claims }, { store: deps.ledger, judge, now: deps.clock, signal: input.signal });
  counts.verified = verified.counts.verified; counts.downgraded = verified.counts.downgraded; counts.rejected = verified.counts.rejected;
  counts.unverified = verified.counts.unverified; counts.invalid = verified.counts.invalid;
  counts.budgetRefused = judge.refusals();

  const insights: Insight[] = [];
  for (const c of verified.claims) {
    if (c.status !== "verified" && c.status !== "downgraded") continue;
    insights.push({
      id: newInsightId(), projectId, runId, type: c.claimType as InsightType, claimId: c.id,
      themeId: themeFor(input.themes, c.evidenceIds), confidence: confidenceOf(c.status, c.strength),
    });
  }
  counts.shipped = insights.length;
  for (const g of verified.gaps) gaps.push({ reason: g.reason.slice(0, 80), ...(g.claimId ? { claimId: g.claimId } : {}) });
  return { insights, gaps, counts, ...(counts.budgetRefused > 0 ? { stopReason: "budget" as const } : {}) };
}
