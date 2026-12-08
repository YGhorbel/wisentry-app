import type { Brief } from "../brief/schema";
import { ASK_ORDER, ESSENTIALS, ONBOARDING_LIMITS, SHARPEN, type AskField, type Intent, type OnboardingRecord, type Plan } from "./schema";

/** What the Guide does this turn. Decided by code from the Brief and the record, never by the model. */
export type { Plan };

const filled = (b: Brief, f: AskField) => b[f].status !== "missing";
export const essentialsDone = (b: Brief) => ESSENTIALS.every((f) => filled(b, f));
const noInput = (b: Brief) => !b.sourceUrl && (["product", "oneLiner", "audience", "problem"] as const).every((f) => b[f].status === "missing");

type PlanInput = { brief: Brief; record: OnboardingRecord; intent: Intent; hasPatch: boolean; classPending?: boolean };

/** `classPending` (C4): the project has no business class yet. Then no plan may finish the onboarding: a confirmClass stands in for it. */
export function plan(i: PlanInput): Plan {
  const p = planFree(i);
  return i.classPending && p.action === "finalize" ? { action: "confirmClass", template: true, gate: true } : p;
}

function planFree(i: PlanInput): Plan {
  const { brief, record, intent } = i;
  const { softTurns, hardTurns } = ONBOARDING_LIMITS;

  if (intent === "continue") return noInput(brief) && !record.linkAsked ? { action: "askLink" } : { action: "finalize" };
  if (record.turns >= hardTurns) return { action: "hardCap", template: true };

  let preface: "redirect" | "question" | undefined;
  let template: boolean | undefined;
  if (intent === "off-topic") {
    if (record.offTopic <= 1) preface = "redirect";
    else template = true; // one polite redirect, then the form-style prompts
  } else if (intent === "question") preface = "question";

  const next = ((): Plan => {
    if (record.siteRead && brief.product.status === "observed" && !record.siteConfirmAsked) return { action: "confirmSite" };
    for (const f of ESSENTIALS) if (!filled(brief, f) && !(record.asked[f] > 0)) return { action: "ask", field: f };
    if (i.classPending && !record.classConfirmAsked && essentialsDone(brief)) return { action: "confirmClass", template: true }; // worded by code: it names the proposal
    if (record.turns >= softTurns && !record.continueOffered) return { action: "offerContinue" };
    for (const f of SHARPEN) if (!filled(brief, f) && !(record.asked[f] > 0)) return { action: "ask", field: f };
    // Nothing left to ask: offer once, then a plain acknowledgement lets the founder through.
    return record.continueOffered && !i.hasPatch && intent === "answer" ? { action: "finalize" } : { action: "offerContinue" };
  })();
  return { ...next, ...(preface ? { preface } : {}), ...(template ? { template } : {}) };
}

/** Records what the plan asked, so the same question is never asked twice. */
export function recordPlan(r: OnboardingRecord, p: Plan): OnboardingRecord {
  const out = { ...r, asked: { ...r.asked } };
  if (p.action === "ask") out.asked[p.field] = (out.asked[p.field] ?? 0) + 1;
  if (p.action === "askLink") out.linkAsked = true;
  if (p.action === "confirmSite") out.siteConfirmAsked = true;
  if (p.action === "offerContinue") out.continueOffered = true;
  if (p.action === "confirmClass") out.classConfirmAsked = true;
  if (p.action === "confirmClass" && p.gate) out.classGate = true;
  return out;
}

export { ASK_ORDER };
