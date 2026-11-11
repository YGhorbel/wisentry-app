import { createStep } from "@mastra/core/workflows";
import { z } from "zod";
import { runChecks } from "./checks";
import type { Judge, JudgeUsage } from "./judge";
import { ClaimInputSchema, ClaimSchema, newClaimId, type Claim, type ClaimInput, type Kind, type Rule, type Strength } from "./schema";
import type { LedgerStore } from "./store";

/**
 * The Verifier (P02, 02-agent-design.md 3.1 and 5.3). Order: deterministic checks first, then the judge on what survived.
 * Outcome per claim: verified, downgraded (weaker wording, kind or strength stepped down), rejected (dropped, listed as a gap),
 * or unverified (the judge could not answer: excluded, never accepted). Store failures throw; they are not "everything rejected".
 */
export const MAX_CLAIMS_PER_CALL = 200;

export const VerifyInputSchema = z.object({
  projectId: z.string().min(1).max(200),
  runId: z.string().min(1).max(200),
  claims: z.array(z.unknown()).max(MAX_CLAIMS_PER_CALL),
});
export type VerifyInput = z.infer<typeof VerifyInputSchema>;

const Gap = z.object({ claimId: z.string().optional(), index: z.number().int().optional(), reason: z.string() });
export const VerifyOutputSchema = z.object({
  claims: z.array(ClaimSchema),
  gaps: z.array(Gap),
  counts: z.object({ verified: z.number(), downgraded: z.number(), rejected: z.number(), unverified: z.number(), invalid: z.number() }),
  usage: z.object({ inputTokens: z.number(), outputTokens: z.number() }),
});
export type VerifyOutput = z.infer<typeof VerifyOutputSchema>;

export type VerifyDeps = {
  store: LedgerStore;
  judge: Judge;
  now: () => Date;
  opts?: { staleDays?: number; thresholds?: Parameters<typeof runChecks>[3]["thresholds"] };
  signal?: AbortSignal;
};

const KIND_DOWN: Record<Kind, Kind> = { observed: "inferred", inferred: "hypothesised", hypothesised: "hypothesised" };
const STRENGTH_DOWN: Record<Strength, Strength> = { strong: "moderate", moderate: "weak", weak: "weak" };
const uniq = <T,>(a: T[]): T[] => [...new Set(a)];

export async function verifyClaims(input: VerifyInput, deps: VerifyDeps): Promise<VerifyOutput> {
  const { projectId, runId } = VerifyInputSchema.parse(input);
  const out: Claim[] = [];
  const gaps: VerifyOutput["gaps"] = [];
  const counts = { verified: 0, downgraded: 0, rejected: 0, unverified: 0, invalid: 0 };
  const usage: JudgeUsage = { inputTokens: 0, outputTokens: 0 };
  const rules: Record<string, number> = {};
  const tally = (rs: string[]) => rs.forEach((r) => (rules[r] = (rules[r] ?? 0) + 1));

  for (const [index, raw] of input.claims.entries()) {
    const parsed = ClaimInputSchema.safeParse(raw);
    if (!parsed.success) { counts.invalid++; gaps.push({ index, reason: "invalid_claim" }); tally(["invalid_claim"]); continue; }
    const c: ClaimInput = parsed.data;
    const evidence = await deps.store.getEvidence(projectId, c.evidenceIds);
    const sources = await deps.store.getSources(projectId, uniq([...evidence.values()].map((e) => e.sourceId)));
    const checks = runChecks(c, evidence, sources, { now: deps.now(), staleDays: deps.opts?.staleDays, thresholds: deps.opts?.thresholds });
    const id = newClaimId();
    const droppedRules = checks.dropped.map((d) => d.rule);

    if (checks.reject) {
      const reasons = uniq<Rule>([checks.reject, ...droppedRules]);
      out.push({ ...c, id, status: "rejected", caveats: [], reasons });
      counts.rejected++; gaps.push({ claimId: id, reason: checks.reject }); tally(reasons);
      continue;
    }

    const j = await deps.judge(c, checks.kept, { signal: deps.signal });
    if (j.kind === "unverified") {
      if (j.usage) { usage.inputTokens += j.usage.inputTokens; usage.outputTokens += j.usage.outputTokens; }
      const reasons = uniq<Rule>([...droppedRules, ...checks.downgrades, "judge_unavailable"]);
      out.push({ ...c, id, status: "unverified", caveats: checks.caveats, reasons });
      counts.unverified++; gaps.push({ claimId: id, reason: "judge_unavailable" }); tally([...reasons, `judge:${j.cause}`]);
      continue;
    }
    usage.inputTokens += j.usage.inputTokens; usage.outputTokens += j.usage.outputTokens;
    const judge = { model: j.model, verdict: j.verdict, reason: j.reason };

    if (j.verdict === "unsupported") {
      const reasons = uniq<Rule>([...droppedRules, "judge_unsupported"]);
      out.push({ ...c, id, status: "rejected", caveats: [], reasons, judge });
      counts.rejected++; gaps.push({ claimId: id, reason: "judge_unsupported" }); tally(reasons);
      continue;
    }

    const downgrades: Rule[] = [...checks.downgrades];
    const caveats = [...checks.caveats];
    if (j.verdict === "partial") { downgrades.push("judge_partial"); caveats.push(`Only partly supported: ${j.reason.slice(0, 200)}`); }
    let { kind, strength } = c;
    for (let i = 0; i < downgrades.length; i++) { kind = KIND_DOWN[kind]; strength = STRENGTH_DOWN[strength]; }
    const reasons = uniq<Rule>([...droppedRules, ...downgrades]);
    const status = downgrades.length ? "downgraded" : "verified";
    out.push({ ...c, id, kind, strength, status, caveats, reasons, judge });
    counts[status]++; tally(reasons);
  }

  await deps.store.saveClaims(projectId, runId, out);
  // Counts and rule names only: claim and quote text can carry user content.
  console.info(JSON.stringify({ level: "info", step: "ledger.verify", runId, counts, rules }));
  return { claims: out, gaps, counts, usage };
}

export function createVerifyClaimsStep(deps: VerifyDeps) {
  return createStep({
    id: "verifyClaims",
    inputSchema: VerifyInputSchema,
    outputSchema: VerifyOutputSchema,
    execute: async ({ inputData, abortSignal }): Promise<VerifyOutput> => verifyClaims(inputData, { ...deps, signal: abortSignal ?? deps.signal }),
  });
}
