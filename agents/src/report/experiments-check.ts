import { checkSentence, namesIn, type SourceClaim } from "./check";
import { CHANNEL_METRICS, CHANNELS, DECISION_RULES, MAX_CHANGE_CHARS, MAX_EXPERIMENTS, METRICS, newExperimentId, type Channel, type DecisionRule, type Experiment, type ExperimentDraft, type Metric } from "./experiments-schema";
import { lintProse } from "./lint";
import { newSentenceId } from "./schema";
import { UNCHECKABLE } from "./wording";

/**
 * The deterministic check of one experiment (brick 10). Judged against the shipped claims alone: the basis is checked like any report sentence, the change
 * may carry no number, no unknown name and no absence or total word, and the decision rule is made here from a table, never by a model.
 */
export type ExperimentCtx = { claims: Map<string, SourceClaim>; segmentIds: Set<string>; brandNames: string[] };
export type ExperimentCheck = { experiment: Experiment } | { ok: false; reason: string };

const oneSentence = (t: string): boolean => [...new Intl.Segmenter("en", { granularity: "sentence" }).segment(t.trim())].filter((x) => x.segment.trim()).length === 1;
const words = (s: string): string[] => (s.toLowerCase().match(/\p{L}[\p{L}\p{N}'-]*/gu) ?? []).map((w) => w.replace(/^['-]+|['-]+$/g, "")).filter(Boolean);

export function buildDecisionRule(metric: Metric): DecisionRule {
  const t = DECISION_RULES[metric];
  return {
    metric, direction: "increase", minPerArm: t.minPerArm, maxDays: t.maxDays, minRelativeLiftPct: t.minRelativeLiftPct, unit: t.unit, source: "default",
    text: `Run both versions for at most ${t.maxDays} days, with at least ${t.minPerArm} ${t.unit} on each. Adopt the change if the ${t.label} is at least ${t.minRelativeLiftPct}% higher than the current version; otherwise keep the current version.`,
  };
}

export function checkExperiment(d: ExperimentDraft, ctx: ExperimentCtx): ExperimentCheck {
  const change = d.change.trim();
  if (!change || !d.audienceClaimId || !(CHANNELS as readonly string[]).includes(d.channel) || !(METRICS as readonly string[]).includes(d.metric)) return { ok: false, reason: "experiment_shape" };
  const channel = d.channel as Channel, metric = d.metric as Metric;
  if (!CHANNEL_METRICS[channel].includes(metric)) return { ok: false, reason: "experiment_shape" };

  if (!ctx.segmentIds.has(d.audienceClaimId) || !ctx.claims.has(d.audienceClaimId)) return { ok: false, reason: "experiment_unmapped" };
  if (d.basis.claimIds.length === 0 || d.basis.claimIds.some((id) => !ctx.claims.has(id))) return { ok: false, reason: "experiment_unmapped" };

  const basisText = d.basis.text.trim();
  const b = checkSentence({ text: basisText, claimIds: d.basis.claimIds }, { claims: ctx.claims, brandNames: ctx.brandNames });
  if (!b.ok) return b;

  // The change is a suggestion, not a finding: no digits at all, names only from what it relies on, no absence or total word.
  const ids = [...new Set([...d.basis.claimIds, d.audienceClaimId])];
  const corpus = ids.flatMap((id) => { const c = ctx.claims.get(id)!; return [c.text, ...c.quotes]; }).join("\n");
  const known = new Set([...words(corpus), ...ctx.brandNames.flatMap(words)]);
  if (change.length > MAX_CHANGE_CHARS || !oneSentence(change)) return { ok: false, reason: "experiment_change_shape" };
  if (/\d/.test(change)) return { ok: false, reason: "experiment_change_number" };
  if (UNCHECKABLE.test(change) || lintProse(change).length > 0) return { ok: false, reason: "experiment_change_wording" };
  for (const n of namesIn(change)) if (!words(n).every((w) => known.has(w))) return { ok: false, reason: "experiment_change_name" };

  return {
    experiment: {
      id: newExperimentId(),
      hypothesis: { change, basis: { id: newSentenceId(), text: basisText, claimIds: [...d.basis.claimIds] } },
      audienceClaimId: d.audienceClaimId, channel, metric, decisionRule: buildDecisionRule(metric), claimIds: ids.slice(0, 6),
    },
  };
}

/** Keeps the first experiment per (channel, basis claims) and at most three in all. Never reads text. */
export function dedupeExperiments(list: Experiment[], max = MAX_EXPERIMENTS): { kept: Experiment[]; duplicates: number } {
  const seen = new Set<string>();
  const kept: Experiment[] = [];
  let duplicates = 0;
  for (const e of list) {
    const key = `${e.channel}|${[...e.hypothesis.basis.claimIds].sort().join(",")}`;
    if (seen.has(key)) { duplicates++; continue; }
    seen.add(key);
    if (kept.length < max) kept.push(e);
  }
  return { kept, duplicates };
}
