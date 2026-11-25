import type { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { z } from "zod";
import { scanForInjection } from "../brief/injection";
import { logFailure } from "../brief/log";
import { RUN_METER_KEY, budgetedJudge, newMeter, settleSteps } from "../insights/budget-guard";
import type { DraftClaim } from "../insights/schema";
import { WITHHELD, searchEvidenceFor, type InsightReadDeps } from "../insights/search";
import { LEDGER_PROJECT_KEY } from "../ledger/guard";
import type { Judge } from "../ledger/judge";
import type { LedgerStore } from "../ledger/store";
import { verifyClaims } from "../ledger/verify";
import type { Budget } from "../listener/budget";
import { ABSTAIN_DEFAULTS, abstainMinSim, shouldAbstain } from "./abstain";
import { answerPrompt } from "./agent";
import { abstainAnswer, honestAnswer } from "./honest";
import { ChatDraftSchema, GAP_TOPICS, type ChatAnswer, type GapTopic } from "./schema";

/**
 * Founder chat step 5: answer one ask with only what the ledger backs. The ask is scanned, the ledger is searched, and the answer abstains
 * before any model call when too few rows are close enough. Otherwise one guarded draft, then every claim through the Verifier. Only verified
 * or downgraded claims are kept; everything else becomes a "not known yet" topic id. The answer is returned whole (no streaming).
 */
export type AnswerDeps = {
  read: InsightReadDeps; agent: Pick<Agent, "generate">; judge: Judge; ledger: LedgerStore; clock: () => Date;
  env?: Record<string, string | undefined>;
};
export type AnswerInput = { projectId: string; runId: string; ask: string; budget: Budget; k?: number; signal?: AbortSignal };
export type AnswerStop = "budget" | "guard_blocked" | "answer_error" | "answer_fallback";
export type AnswerResult = { answer: ChatAnswer; stop?: AnswerStop };

export const ASK_MAX = 1000;
/** Rows the search returns: at least this many, so the draft has more to cite than the abstain floor needs. */
export const SEARCH_K = 8;

const Input = z.object({
  projectId: z.string().min(1).max(200),
  runId: z.string().min(1).max(200),
  ask: z.string().trim().min(1).max(ASK_MAX),
  k: z.number().int().min(1).max(50).optional(),
});

const EMPTY_DRAFT = { claims: [], gaps: [] };

/** Cue words per topic, checked in GAP_TOPICS order. A rough guess used only to name the gaps of an abstained answer; `fact` has no cue. */
const CUES: Partial<Record<GapTopic, RegExp>> = {
  demand: /\b(demand|wants?|needs?|looking for|interest(?:ed)?)\b/,
  objection: /\b(objections?|complain\w*|concerns?|hesitat\w*|blockers?|dislikes?)\b/,
  segment: /\b(segments?|audiences?|personas?|who (?:buys|uses|pays))\b/,
  competitor: /\b(competitors?|competition|alternatives?|rivals?)\b/,
  why: /\bwhy\b|\bchurn\w*|\bleav(?:e|es|ing)\b|\bswitch\w*|\bstop\w*/,
  revenue: /\b(revenue|pric\w*|pay\w*|money|costs?|mrr|arr|sales)\b/,
  traffic: /\b(traffic|visits?|visitors?|reach|seo)\b/,
};

/** Pure. The topic ids an ask seems to be about, in GAP_TOPICS order. Only ids leave this function, never the ask. */
export function askTopics(ask: string): GapTopic[] {
  const s = ask.toLowerCase();
  return GAP_TOPICS.filter((t) => CUES[t]?.test(s));
}

/** Pure. Q5: claims are plain text. Links keep their label; bold, underline and code marks go; a leading heading, bullet or number goes. */
export function plainText(s: string): string {
  return s
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\*\*|__|`/g, "")
    .replace(/^\s*(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+)/, "")
    .replace(/\s+/g, " ")
    .trim();
}

const stopAnswer = (): ChatAnswer => ({ claims: [], gaps: [{ kind: "not_known_yet", topicId: "other" }], coverage: { drafted: 0, kept: 0, dropped: 0, ratio: 0 } });

function done(answer: ChatAnswer, stop?: AnswerStop): AnswerResult {
  // Numbers and enums only: never the ask, a quote or a claim.
  console.info(JSON.stringify({ level: "info", msg: "answer", stop, abstained: answer.abstained, drafted: answer.coverage.drafted, kept: answer.coverage.kept, gaps: answer.gaps.length }));
  return stop ? { answer, stop } : { answer };
}

export async function answerAsk(deps: AnswerDeps, input: AnswerInput): Promise<AnswerResult> {
  const { projectId, runId, ask, k } = Input.parse({ projectId: input.projectId, runId: input.runId, ask: input.ask, k: input.k });
  const { budget, signal } = input;

  // The founder's ask is text a model will read: the free scan runs on it first, as on every other outside text.
  if (scanForInjection(ask).length > 0) return done(stopAnswer(), "guard_blocked");

  const read = { ...deps.read, budget }; // one run budget covers the query embed, the draft and the judge
  const found = await searchEvidenceFor(read, projectId, { query: ask, k: Math.max(k ?? ABSTAIN_DEFAULTS.k, SEARCH_K) });
  const reason = shouldAbstain(found, { k: k ?? ABSTAIN_DEFAULTS.k, minSim: abstainMinSim(deps.env, deps.read.embedder?.space) });
  if (reason) return done(abstainAnswer(reason, askTopics(ask)));

  const meter = newMeter(budget);
  const requestContext = new RequestContext();
  requestContext.set(LEDGER_PROJECT_KEY, projectId);
  requestContext.set(RUN_METER_KEY, meter);

  let res: Awaited<ReturnType<AnswerDeps["agent"]["generate"]>>;
  try {
    res = await deps.agent.generate(answerPrompt(ask, found.items), {
      requestContext,
      ...(signal ? { abortSignal: signal } : {}),
      structuredOutput: { schema: ChatDraftSchema, jsonPromptInjection: true, errorStrategy: "fallback", fallbackValue: EMPTY_DRAFT },
    });
  } catch (e) {
    logFailure("answer.generate", e);
    if (meter.lastEstimate.inputTokens > 0) budget.spend("model", meter.lastEstimate); // the step in flight was quoted, never paid
    return done(stopAnswer(), "answer_error");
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
    return done(stopAnswer(), budgetStop ? "budget" : "guard_blocked");
  }
  const parsed = ChatDraftSchema.safeParse(res.object);
  if (res.usedFallbackValue || !parsed.success) return done(stopAnswer(), "answer_fallback");

  // A claim may cite only quotes this search showed the model (withheld ones were never shown). Anything else never reaches the Verifier.
  const shown = new Set(found.items.filter((i) => i.quote !== WITHHELD).map((i) => i.id));
  const sent: DraftClaim[] = [];
  const screened: DraftClaim[] = [];
  for (const c of parsed.data.claims) {
    if (c.evidenceIds.length > 0 && c.evidenceIds.every((id) => shown.has(id))) sent.push({ ...c, text: plainText(c.text) });
    else screened.push(c);
  }
  const draft = { claims: sent, gaps: parsed.data.gaps };
  if (sent.length === 0) return done(honestAnswer(draft, { claims: [], gaps: [], counts: { verified: 0, downgraded: 0, rejected: 0, unverified: 0, invalid: 0 }, usage: { inputTokens: 0, outputTokens: 0 } }, undefined, screened));

  const judge = budgetedJudge(deps.judge, budget);
  const verified = await verifyClaims({ projectId, runId, claims: sent }, { store: deps.ledger, judge, now: deps.clock, signal });
  return done(honestAnswer(draft, verified, undefined, screened), judge.refusals() > 0 ? "budget" : undefined);
}
