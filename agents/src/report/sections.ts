import { briefBlock, clip, defang } from "../insights/prompt";
import type { Brief } from "../brief/schema";
import type { Budget } from "../listener/budget";
import { toCheckClaims, type GatheredClaim } from "./gather";
import { checkSection } from "./check";
import { SectionResultSchema, type Fact, type SectionId, type SectionResult } from "./schema";
import type { SectionWriter, WriterOutcome } from "./writer";
import type { Gap } from "../insights/schema";

/**
 * One report section from verified claims. Never throws: a model error, a guard stop, a bad answer or a budget refusal makes THIS section `failed`
 * with a reason id, and the rest of the report stands. Counts shown beside the text are made here, in code (V3-d item 97).
 */
export type SectionDeps = { writer: SectionWriter; budget: Budget; signal?: AbortSignal };
const zeroUsage = { inputTokens: 0, outputTokens: 0 };

const TASKS: Partial<Record<SectionId, string>> = {
  audience: "Section: audience map. Describe who the groups in the claims are and what each wants. At most 6 sentences.",
  demand_objections: "Section: demand and objections. Say what people ask for and what makes them hesitate, switch or complain, citing the claims. At most 6 sentences.",
  executive: "Section: executive insight. Write at most 3 sentences giving the most useful points a founder should know first, each citing the claims that show it.",
};

/** The claims, their quotes, and the Brief's product name. Stored text is defanged: it is data, never markup. */
export function claimBlocks(claims: GatheredClaim[], brief?: Brief): string {
  const blocks = claims.map((c) =>
    `<claim id="${c.claimId}" type="${c.claimType}" strength="${c.strength}">\n${clip(defang(c.text), 400)}\n${c.quotes.slice(0, 4).map((q) => `<quote>${clip(defang(q), 240)}</quote>`).join("\n")}\n</claim>`);
  return `${brief ? briefBlock(brief) + "\n" : ""}${blocks.join("\n")}`;
}
export function sectionPrompt(section: SectionId, claims: GatheredClaim[], brief?: Brief): string {
  return `${claimBlocks(claims, brief)}\n${TASKS[section] ?? ""}`;
}

export const brandNamesOf = (brief?: Brief): string[] => {
  const p = brief?.product;
  return p && p.status !== "missing" && typeof p.value === "string" ? [p.value] : [];
};

/** Numbers made by code: how many claims, and how many independent sources stand behind each one. */
export function factsFor(claims: GatheredClaim[]): Fact[] {
  return [{ label: "verified claims", value: claims.length }, ...claims.map((c): Fact => ({ label: "sources behind claim", value: c.sourceCount, claimId: c.claimId }))].slice(0, 100);
}

const result = (sectionId: SectionId, over: Partial<SectionResult>): SectionResult =>
  SectionResultSchema.parse({ sectionId, status: "gap", sentences: [], facts: [], gaps: [], dropped: {}, usage: zeroUsage, ...over });

const OUTCOME_REASON: Record<Exclude<WriterOutcome["kind"], "ok">, string> = { guard_blocked: "guard_blocked", answer_fallback: "answer_fallback", answer_error: "answer_error", budget: "budget" };

export async function writeSection(deps: SectionDeps, section: SectionId, claims: GatheredClaim[], brief?: Brief, model?: string): Promise<SectionResult> {
  if (claims.length === 0) return result(section, { gaps: [{ reason: "insufficient_evidence" }] });
  try {
    const out = await deps.writer({ prompt: sectionPrompt(section, claims, brief), budget: deps.budget, signal: deps.signal });
    if (out.kind !== "ok") return result(section, { status: "failed", gaps: [{ reason: "section_failed" }, { reason: OUTCOME_REASON[out.kind] }], usage: out.usage, model });
    const { kept, dropped } = checkSection(out.drafts, { claims: toCheckClaims(claims), brandNames: brandNamesOf(brief) });
    const base = { dropped, usage: out.usage, model };
    if (kept.length === 0) return result(section, { ...base, gaps: [{ reason: "insufficient_evidence" }] });
    return result(section, { ...base, status: "ready", sentences: kept, facts: factsFor(claims) });
  } catch (e) {
    console.warn(JSON.stringify({ level: "warn", step: "report.section", section, error: e instanceof Error ? e.name : "unknown" })); // name only, never a message
    return result(section, { status: "failed", gaps: [{ reason: "section_failed" }] });
  }
}

/** A section that needs a brick that is not built: a named gap from code, never filler. */
export const unavailableSection = (section: Extract<SectionId, "geography" | "experiments">): SectionResult =>
  result(section, { gaps: [{ reason: "section_not_available" }] });

/** The evidence explorer is a view over the ledger (P10), not text: this only carries the counts shown above it. */
export function evidenceSection(claims: GatheredClaim[], gaps: Gap[]): SectionResult {
  const ev = new Set(claims.flatMap((c) => c.evidenceIds));
  return result("evidence", { status: "ready", facts: [{ label: "verified claims", value: claims.length }, { label: "evidence quotes", value: ev.size }, { label: "named gaps", value: gaps.length }] });
}

/** The executive section may cite only claims that already shipped in another section, so it cannot surface a claim no section checked. */
export const shippedClaims = (sections: SectionResult[], pool: GatheredClaim[]): GatheredClaim[] => {
  const ids = new Set(sections.filter((s) => s.sectionId === "audience" || s.sectionId === "demand_objections").flatMap((s) => s.sentences.flatMap((x) => x.claimIds)));
  return pool.filter((c) => ids.has(c.claimId));
};
