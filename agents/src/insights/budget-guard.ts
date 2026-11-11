import type { Processor, ProcessInputStepArgs } from "@mastra/core/processors";
import { logFailure } from "../brief/log";
import type { Budget } from "../listener/budget";
import type { Judge } from "../ledger/judge";

/**
 * Run budget for the insight agents (P07 minimum, same pattern as the Listener's budget.ts). The budget belongs to ONE run, so it travels in the
 * request context (a shared agent cannot hold it). The meter remembers how many model steps were already paid for.
 * Before every model step the guard pays for the steps that finished since the last check (their reported usage, or the estimate when a provider
 * reports none: finding 17) and then asks the quote for the next one. A refusal aborts the loop before the call is made.
 */
export const RUN_METER_KEY = "insightRunMeter";

export type RunMeter = { budget: Budget; counted: number; refusals: number; lastEstimate: { inputTokens: number; outputTokens: number } };
export const newMeter = (budget: Budget): RunMeter => ({ budget, counted: 0, refusals: 0, lastEstimate: { inputTokens: 0, outputTokens: 0 } });

type Ctx = { get(key: string): unknown } | undefined;
export const meterFrom = (rc: Ctx): RunMeter | undefined => {
  const m = rc?.get(RUN_METER_KEY) as RunMeter | undefined;
  return m && typeof m === "object" && "budget" in m && typeof m.counted === "number" && typeof m.refusals === "number" && typeof (m.budget as Budget | undefined)?.quote === "function" ? m : undefined;
};

type StepUsage = { usage?: { inputTokens?: number; outputTokens?: number } };
/** Pays for finished steps that are not counted yet. Usage the provider did not report is replaced by the last estimate. */
export function settleSteps(meter: RunMeter, steps: StepUsage[]): void {
  for (const s of steps.slice(meter.counted)) {
    const i = s.usage?.inputTokens, o = s.usage?.outputTokens;
    meter.budget.spend("model", { inputTokens: typeof i === "number" && i > 0 ? i : meter.lastEstimate.inputTokens, outputTokens: typeof o === "number" && o > 0 ? o : meter.lastEstimate.outputTokens });
    meter.counted++;
  }
}

export const MODEL_OUTPUT_CAP = 2000;
const estimate = (v: unknown): number => Math.ceil(JSON.stringify(v ?? "").length / 4);

export class RunBudgetGuard implements Processor<"run-budget-guard", { rule: string }> {
  readonly id = "run-budget-guard" as const;
  readonly name = "Run budget guard";
  constructor(private readonly maxOutputTokens: number = MODEL_OUTPUT_CAP) {}

  processInputStep({ steps, messages, systemMessages, requestContext, abort }: ProcessInputStepArgs<{ rule: string }>): undefined {
    const meter = meterFrom(requestContext);
    if (!meter) return abort("Run budget unavailable, call blocked", { metadata: { rule: "no_budget" } });
    settleSteps(meter, (steps ?? []) as StepUsage[]);
    meter.lastEstimate = { inputTokens: estimate(messages) + estimate(systemMessages), outputTokens: this.maxOutputTokens };
    if (!meter.budget.quote("model", meter.lastEstimate)) {
      meter.refusals++;
      return abort("Run budget spent", { metadata: { rule: "budget" } });
    }
    return undefined;
  }
}

/** The Verifier's judge, quoted against the run budget before each call. A refused quote is an unverified claim (never accepted). */
export function budgetedJudge(judge: Judge, budget: Budget): Judge & { refusals: () => number } {
  let refusals = 0;
  const fn = (async (claim, kept, opts) => {
    const est = { inputTokens: Math.ceil((claim.text.length + kept.reduce((n, e) => n + e.quote.length, 0) + 1200) / 4), outputTokens: 1200 };
    if (!budget.quote("model", est)) { refusals++; return { kind: "unverified", cause: "budget" } as const; }
    try {
      const r = await judge(claim, kept, opts);
      const u = "usage" in r ? r.usage : undefined;
      budget.spend("model", { inputTokens: u?.inputTokens || est.inputTokens, outputTokens: u?.outputTokens || (r.kind === "verdict" ? 200 : 0) });
      return r;
    } catch (e) {
      logFailure("insights.judge", e);
      budget.spend("model", { inputTokens: est.inputTokens, outputTokens: 0 });
      return { kind: "unverified", cause: "error" } as const; // a judge that throws leaves this claim unverified, not the whole batch lost
    }
  }) as Judge & { refusals: () => number };
  fn.refusals = () => refusals;
  return fn;
}
