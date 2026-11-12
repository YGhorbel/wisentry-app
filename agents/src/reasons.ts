import { RULES } from "./ledger/schema";
import { MINE_DROP_RULES } from "./insights/quotes";

/**
 * P1: one list of reason ids shared by the Listener, enrichment, insights, the report and visibility runs. Ids are additive only:
 * never rename or remove one, because stored rows carry them. Counts are reported per id; a label not in the list counts as "other"
 * and is never merged into a real id. Logs and run counts carry ids only, never text.
 */
export type ReasonKind = "drop" | "gap" | "refusal" | "stop";
export type Reason = { id: string; kind: ReasonKind; label: string; when: string };

const r = (id: string, kind: ReasonKind, label: string, when: string): Reason => ({ id, kind, label, when });

const CORE: Reason[] = [
  r("stale", "drop", "Too old", "the post is older than the window"),
  r("duplicate", "drop", "Duplicate", "same thread, text or near-copy already stored"),
  r("viral", "drop", "Viral", "comments, score or communities over the viral limits"),
  r("off_allowlist", "drop", "Off the allow-list", "a search result on a domain we may not use"),
  r("blocked", "drop", "Blocked", "the page is a bot challenge or the site is not allowed"),
  r("injection_blocked", "drop", "Injection blocked", "the text tripped the injection check"),
  r("quote_not_in_post", "drop", "Quote not in post", "the quoted span is not in the post text"),
  r("guard_blocked", "gap", "Guard blocked", "an output guard stopped the answer (fail-closed)"),
  r("insufficient_evidence", "gap", "Not enough evidence", "a claim or section has too little verified evidence"),
  r("no_evidence", "gap", "No evidence", "a run found no candidate evidence"),
  r("budget", "stop", "Budget", "a quote was refused by the run budget"),
  r("daily_run_cap", "stop", "Daily run cap", "the project reached its runs for the day"),
  r("answer_error", "gap", "Answer error", "the model call failed"),
  r("answer_fallback", "gap", "Answer fallback", "the model output did not match the schema"),
  r("wrong_claim_type", "drop", "Wrong claim type", "a claim of a type this mode may not produce"),
  // Added for AI visibility runs (V2)
  r("no_candidate", "drop", "No candidate", "the answer names no tracked entity, so no judge call"),
  r("quote_not_in_answer", "drop", "Quote not in answer", "a stored quote is not a slice of the answer"),
  r("judge_unavailable", "gap", "Judge unavailable", "the mention judge failed; the answer stays unjudged"),
  r("judge_foreign_passage", "drop", "Foreign passage", "the judge named a passage id we did not send"),
  r("target_terms_blocked", "refusal", "Target terms blocked", "the answer engine is not cleared for this run type"),
  r("over_quote", "stop", "Over quote", "the run quote is over the per-run cap"),
  r("monthly_cap", "stop", "Monthly cap", "the month's spend would pass the cap"),
  r("engine_error", "gap", "Engine error", "an answer engine call failed"),
  r("engine_timeout", "gap", "Engine timeout", "an answer engine call timed out"),
  r("empty_answer", "drop", "Empty answer", "the engine returned no text"),
  r("lease_lost", "stop", "Lease lost", "another worker took the project lease"),
  r("entity_not_tracked", "drop", "Entity not tracked", "an entity id outside the project's tracked list"),
  r("branded_suggestion", "drop", "Branded suggestion", "a suggested prompt names the brand"),
  r("target_not_configured", "refusal", "Target not configured", "the engine has no API key or model id set"),
  r("paused", "stop", "Paused", "the project's visibility runs are paused"),
  r("no_engines", "stop", "No engines", "no answer engine is switched on"),
  r("no_prompts", "stop", "No prompts", "no enabled prompt to ask"),
  r("locked", "stop", "Locked", "another run holds the project lease"),
  r("already_present", "drop", "Already present", "seeding found the entity or prompt already stored and left it alone"),
  r("no_brand", "gap", "No brand name", "the Brief has no product name, so nothing can be seeded"),
];

// Verifier rules and quote-miner drop rules keep their own ids; they are registered here so run stats count them the same way.
const RULE_IDS = new Set<string>([...CORE.map((c) => c.id)]);
const FROM_RULES: Reason[] = [...RULES, ...MINE_DROP_RULES]
  .filter((id) => !RULE_IDS.has(id))
  .map((id) => r(id, "drop", id.replace(/_/g, " "), "set by the Verifier or the quote miner"));

const ALL = [...CORE, ...FROM_RULES.filter((x, i, a) => a.findIndex((y) => y.id === x.id) === i)];
export const REASONS: readonly Reason[] = ALL;
export type ReasonId = string;

const IDS = new Set(ALL.map((x) => x.id));
export const isReasonId = (s: string): boolean => IDS.has(s);
export const toReasonId = (s: string): string => (IDS.has(s) ? s : "other");

export function countByReason(ids: string[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const id of ids) {
    const k = toReasonId(id);
    out[k] = (out[k] ?? 0) + 1;
  }
  return out;
}
