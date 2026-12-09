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
  r("total_cap", "stop", "Overall monthly cap", "the month's spend across all projects would pass the overall cap"),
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
  // Added for the report (brick 7)
  r("sentence_unmapped", "drop", "Sentence not mapped", "a report sentence cites no claim, or a claim this section was not given"),
  r("sentence_shape", "drop", "Sentence shape", "a report sentence is empty, too long, or more than one sentence"),
  r("number_not_shown", "drop", "Number not shown", "a number in a sentence is not in the claims and quotes it cites"),
  r("name_not_shown", "drop", "Name not shown", "a name in a sentence is not in the claims, quotes or Brief it relies on"),
  r("uncheckable_wording", "drop", "Uncheckable wording", "an absence or total word that the cited claims do not use"),
  r("low_overlap", "drop", "Low overlap", "too few of the sentence's words appear in the claims and quotes it cites"),
  r("lint_banned", "drop", "Banned phrase", "the prose lint found a banned phrase or pattern"),
  r("partially_supported", "gap", "Partly supported", "a claim the Verifier only partly supported is kept out of the report"),
  r("insight_run_unavailable", "gap", "Insight run unavailable", "an insight run is missing, of another project, or not finished"),
  r("section_failed", "gap", "Section failed", "a report section could not be written; the rest of the report stands"),
  r("section_not_available", "gap", "Section not available", "the section needs a brick that is not built yet"),
  r("readthrough_reverted", "gap", "Read-through reverted", "the final read-through changed something it may not, so the unedited text stays"),
  r("readthrough_skipped", "gap", "Read-through skipped", "the final read-through failed or was refused, so the unedited text stays"),
  r("gapfill_no_result", "gap", "Gap-fill found nothing", "a capped search for a named gap returned nothing admissible"),
  r("source_failed", "drop", "Source failed", "a source could not be stored, so none of its quotes were admitted"),
  r("evidence_failed", "drop", "Evidence failed", "a quote could not be stored as evidence"),
  r("quote_too_short", "drop", "Quote too short", "the quote is shorter than the minimum that can mean anything"),
  r("sentence_unsupported", "drop", "Sentence unsupported", "the sentence judge found the sentence not supported by the claims it cites"),
  r("sentence_partial", "drop", "Sentence partly supported", "the sentence judge found the sentence only partly supported by the claims it cites"),
  r("sentence_unchecked", "drop", "Sentence unchecked", "the sentence judge could not answer, so the sentence does not ship (fail closed)"),
  r("gapfill_capped", "stop", "Gap-fill capped", "the report reached its gap-fill limit"),
  // Added for experiments (brick 10)
  r("experiment_shape", "drop", "Experiment shape", "an experiment lacks a field, names an unknown channel or metric, or pairs a metric the channel does not offer"),
  r("experiment_unmapped", "drop", "Experiment not mapped", "an experiment cites a claim that did not ship, or an audience that is not a shipped segment claim"),
  r("experiment_change_rejected", "drop", "Change rejected", "retired: split into the four experiment_change_* ids below; kept because ids are never removed"),
  r("experiment_change_shape", "drop", "Change shape", "the proposed change is longer than one short sentence"),
  r("experiment_change_number", "drop", "Change has a number", "the proposed change contains a digit; numbers in an experiment come from code"),
  r("experiment_change_wording", "drop", "Change wording", "the proposed change uses an absence or total word or banned prose"),
  r("experiment_change_name", "drop", "Change names something unknown", "the proposed change names a product, place or person that is not in the claims or the Brief"),
  r("experiment_duplicate", "drop", "Experiment duplicate", "same channel and same basis claims as an experiment already kept"),
  r("fewer_experiments", "gap", "Fewer than three experiments", "fewer than three experiments passed the checks"),
  // Added for monitoring (step J)
  r("small_sample", "gap", "Small sample", "a theme has too few items in the window to call it growing"),
  r("concentrated", "gap", "Concentrated", "one source gives most of a theme's items, so it is one voice and not a pattern"),
  r("cooldown", "drop", "Cooldown", "the same alert was raised for the same subject inside the cooldown"),
  r("alert_cap", "drop", "Alert cap", "the run already sent its limit of alerts to the inbox, so this one is only counted"),
  r("no_new_evidence", "gap", "No new evidence", "the monitor found no new evidence since its last run"),
  r("feed_terms_blocked", "refusal", "Feed terms not cleared", "the feed's terms are pending or blocked, so it is not read"),
  r("feed_platform_banned", "refusal", "Platform never read", "the feed is on a platform we never read (Reddit, X and similar)"),
  r("feed_unreadable", "gap", "Feed unreadable", "the feed could not be fetched or held no items"),
  r("no_competitors", "gap", "No competitors tracked", "no enabled competitor, so no feed item can be matched"),
  r("no_url", "drop", "No address", "a feed item has no usable web address"),
  r("baseline_run", "gap", "Baseline run", "the first monitor run only records the starting state and raises no alerts"),
  r("abandoned_no_heartbeat", "stop", "Abandoned", "the run showed no progress for longer than the abandon threshold, so its process is taken as dead (H19 sweep)"),
  r("unknown", "stop", "Unknown", "a run stopped with a reason that is not in this list; the raw value is never stored (H2 run record)"),
  // Added for the per-day spend caps (H20, ADR #158 D3), UTC day
  r("day_cap", "stop", "Day cap", "today's spend for the project would pass its day cap"),
  r("total_day_cap", "stop", "Overall day cap", "today's spend across all projects would pass the overall day cap"),
  // Added for the Linkup day caps (founder decision 2026-11-19, #192 Q5): Linkup dollars only, UTC day, never raised from a project
  r("linkup_day_cap", "stop", "Linkup day cap", "today's Linkup spend for the project would pass its Linkup day cap"),
  r("linkup_total_day_cap", "stop", "Overall Linkup day cap", "today's Linkup spend across all projects would pass the overall Linkup day cap"),
  // Added for class packs (C3 of ADR #179)
  r("not_in_pack", "refusal", "Not in the class pack", "the project's business class pack does not allow this source, engine or tool"),
  // Added for the class UI (C5 of ADR #179)
  r("pack_stale", "stop", "Class pack changed", "a resumed run started under a class pack version the code no longer has; start a new run"),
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
