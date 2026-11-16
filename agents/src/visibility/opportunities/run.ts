import { scanForInjection } from "../../brief/injection";
import type { Agent } from "@mastra/core/agent";
import { RequestContext } from "@mastra/core/request-context";
import { diagnoseUnparsed } from "../../brief/diagnose";
import { logFailure } from "../../brief/log";
import { RUN_METER_KEY, budgetedJudge, newMeter, settleSteps } from "../../insights/budget-guard";
import { confidenceOf, type Gap } from "../../insights/schema";
import { LEDGER_PROJECT_KEY } from "../../ledger/guard";
import type { Judge } from "../../ledger/judge";
import type { ClaimInput } from "../../ledger/schema";
import type { LedgerStore } from "../../ledger/store";
import { verifyClaims } from "../../ledger/verify";
import type { Budget } from "../../listener/budget";
import type { VisStore } from "../store";
import { UNCHECKABLE } from "../../report/wording";
import { buildGapPack, numbersIn, type GapPack, type PackOpts } from "./pack";
import { OpportunityAnswerSchema, newOpportunityId, type Opportunity } from "./schema";

/**
 * V3-d runner: evidence pack, one guarded generation, the code checks below, then every surviving claim through the Verifier. Only verified or
 * downgraded claims become opportunities; everything else is a gap with a reason. Nothing from an answer the guard blocked reaches the Verifier.
 * Code checks on each draft, before the Verifier: the domain is one we gave the writer; every cited id belongs to THAT domain's evidence;
 * the claim is a "competitor" claim; every number in its text is in the quotes it cites and every number in its title was in the prompt (counts are made by code); and its text has no absence or total word (never, only, always, ...), which a single answer's quote cannot show.
 */
export type OpportunityDeps = { ledger: LedgerStore; store: VisStore; agent: Agent; judge: Judge; clock: () => Date };
export type OpportunityInput = PackOpts & { projectId: string; runId: string; budget: Budget; signal?: AbortSignal };
export type OpportunityCounts = {
  gapDomains: number; sources: number; evidence: number; drafted: number; shipped: number; verified: number; downgraded: number; rejected: number; unverified: number; invalid: number;
  unknownDomain: number; injectionBlocked: number; evidenceOutsideDomain: number; wrongClaimType: number; numberNotShown: number; uncheckableWording: number; partiallySupported: number; duplicate: number;
  guardBlocked: number; answerFallback: number; answerError: number; budgetRefused: number;
};
export type OpportunityResult = { opportunities: Opportunity[]; gaps: Gap[]; counts: OpportunityCounts; stopReason?: "budget"; pack?: Pick<GapPack, "counts"> };


const zero = (): OpportunityCounts => ({
  gapDomains: 0, sources: 0, evidence: 0, drafted: 0, shipped: 0, verified: 0, downgraded: 0, rejected: 0, unverified: 0, invalid: 0,
  unknownDomain: 0, injectionBlocked: 0, evidenceOutsideDomain: 0, wrongClaimType: 0, numberNotShown: 0, uncheckableWording: 0, partiallySupported: 0, duplicate: 0, guardBlocked: 0, answerFallback: 0, answerError: 0, budgetRefused: 0,
});

export async function runOpportunities(deps: OpportunityDeps, input: OpportunityInput): Promise<OpportunityResult> {
  const { projectId, runId, budget } = input;
  const counts = zero();
  const gaps: Gap[] = [];
  const pack = await buildGapPack(deps, projectId, input);
  counts.gapDomains = pack.domains.length; counts.sources = pack.counts.sources; counts.evidence = pack.counts.evidence;
  if (pack.domains.length === 0) return { opportunities: [], gaps: [{ reason: "no_gaps" }], counts, pack };

  // Domain names and counts come from answer engines' citations (attacker-controlled text); the quotes were scanned when they were admitted as evidence. Scan the whole prompt once more before it reaches the model.
  if (scanForInjection(pack.prompt).length > 0) { counts.injectionBlocked = 1; return { opportunities: [], gaps: [{ reason: "injection_blocked" }], counts, pack }; }
  const meter = newMeter(budget);
  const requestContext = new RequestContext();
  requestContext.set(LEDGER_PROJECT_KEY, projectId);
  requestContext.set(RUN_METER_KEY, meter);

  let res: Awaited<ReturnType<Agent["generate"]>>;
  try {
    res = await deps.agent.generate(pack.prompt, {
      requestContext,
      ...(input.signal ? { abortSignal: input.signal } : {}),
      structuredOutput: { schema: OpportunityAnswerSchema, jsonPromptInjection: true, errorStrategy: "fallback", fallbackValue: { opportunities: [] } },
    });
  } catch (e) {
    logFailure("opportunities.generate", e);
    if (meter.lastEstimate.inputTokens > 0) budget.spend("model", meter.lastEstimate); // the step in flight was quoted but never paid
    counts.answerError = 1;
    return { opportunities: [], gaps: [{ reason: "answer_error" }], counts, pack };
  }
  const usage = res.usage as { inputTokens?: number; outputTokens?: number } | undefined;
  const steps = (res.steps ?? []) as Array<{ usage?: { inputTokens?: number; outputTokens?: number } }>;
  if (steps.length === 0 && meter.counted === 0 && (usage?.inputTokens || usage?.outputTokens)) budget.spend("model", { inputTokens: usage?.inputTokens ?? 0, outputTokens: usage?.outputTokens ?? 0 });
  else settleSteps(meter, steps);

  if (res.tripwire) {
    if ((res.tripwire.metadata as { rule?: string } | undefined)?.rule === "budget") { counts.budgetRefused = 1; return { opportunities: [], gaps: [{ reason: "budget" }], counts, stopReason: "budget", pack }; }
    counts.guardBlocked = 1;
    return { opportunities: [], gaps: [{ reason: "guard_blocked" }], counts, pack };
  }
  const parsed = OpportunityAnswerSchema.safeParse(res.object);
  if (res.usedFallbackValue || !parsed.success) {
    // Shape only (field paths and error codes, never a value), so a format failure can be told from a refusal.
    console.warn(JSON.stringify({ level: "warn", step: "opportunities.fallback", ...diagnoseUnparsed(String(res.text ?? ""), OpportunityAnswerSchema) }));
    counts.answerFallback = 1; return { opportunities: [], gaps: [{ reason: "answer_fallback" }], counts, pack }; }

  counts.drafted = parsed.data.opportunities.length;
  const byDomain = new Map(pack.domains.map((d) => [d.domain, d]));
  const seen = new Set<string>();
  const drafts: Array<{ draft: (typeof parsed.data.opportunities)[number]; claim: ClaimInput }> = [];
  for (const d of parsed.data.opportunities) {
    const dom = byDomain.get(d.domain);
    if (!dom) { counts.unknownDomain++; gaps.push({ reason: "unknown_domain" }); continue; }
    if (seen.has(d.domain)) { counts.duplicate++; gaps.push({ reason: "duplicate_domain" }); continue; }
    if (d.claim.claimType !== "competitor") { counts.wrongClaimType++; gaps.push({ reason: "wrong_claim_type" }); continue; }
    const own = new Set(dom.evidence.map((e) => e.id));
    if (!d.claim.evidenceIds.every((id) => own.has(id))) { counts.evidenceOutsideDomain++; gaps.push({ reason: "evidence_outside_domain" }); continue; }
    // A claim is checked against its quotes alone, so it may use only numbers that are in those quotes; counts come from code. A title may use any number the writer was shown.
    const quoted = new Set(numbersIn(dom.evidence.filter((e) => d.claim.evidenceIds.includes(e.id)).map((e) => e.quote).join(" ")));
    if (!numbersIn(d.claim.text).every((n) => quoted.has(n)) || !numbersIn(d.title).every((n) => pack.allowedNumbers.has(n))) { counts.numberNotShown++; gaps.push({ reason: "number_not_shown" }); continue; }
    if (UNCHECKABLE.test(d.claim.text)) { counts.uncheckableWording++; gaps.push({ reason: "uncheckable_wording" }); continue; }
    seen.add(d.domain);
    drafts.push({ draft: d, claim: { ...d.claim } });
  }
  if (drafts.length === 0) return { opportunities: [], gaps, counts, pack };

  const judge = budgetedJudge(deps.judge, budget);
  const verified = await verifyClaims({ projectId, runId, claims: drafts.map((x) => x.claim) }, { store: deps.ledger, judge, now: deps.clock, signal: input.signal });
  counts.verified = verified.counts.verified; counts.downgraded = verified.counts.downgraded; counts.rejected = verified.counts.rejected;
  counts.unverified = verified.counts.unverified; counts.invalid = verified.counts.invalid; counts.budgetRefused = judge.refusals();

  // verifyClaims returns its claims in input order, one per input (invalid ones are counted and listed as gaps but not returned).
  const opportunities: Opportunity[] = [];
  const claimOf = new Map(verified.claims.map((c) => [c.evidenceIds.join(","), c]));
  for (const { draft } of drafts) {
    const c = claimOf.get(draft.claim.evidenceIds.join(","));
    const dom = byDomain.get(draft.domain)!;
    // Only a fully supported claim ships. A downgraded claim (the judge found it partly supported) is a gap: in the third eval an unsupported planted
    // claim came back downgraded, and a recommendation built on a half-supported fact is worse than no recommendation.
    if (c?.status === "downgraded") { gaps.push({ reason: "partially_supported", claimId: c.id }); counts.partiallySupported++; continue; }
    if (!c || c.status !== "verified") continue;
    opportunities.push({
      id: newOpportunityId(), projectId, runId, domain: draft.domain, domainCategory: dom.category, category: draft.category, title: draft.title,
      claimId: c.id, confidence: confidenceOf(c.status, c.strength), gapAnswers: dom.gapAnswers, brandAnswers: dom.brandAnswers, competitors: dom.competitors, prompts: dom.prompts,
    });
  }
  counts.shipped = opportunities.length;
  for (const g of verified.gaps) gaps.push({ reason: g.reason.slice(0, 80), ...(g.claimId ? { claimId: g.claimId } : {}) });
  return { opportunities, gaps, counts, pack, ...(counts.budgetRefused > 0 ? { stopReason: "budget" as const } : {}) };
}
