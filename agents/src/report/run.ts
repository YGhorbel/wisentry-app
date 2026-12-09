import { logFailure } from "../brief/log";
import type { Brief } from "../brief/schema";
import type { Gap } from "../insights/schema";
import type { InsightStore } from "../insights/store";
import type { LedgerStore } from "../ledger/store";
import type { Budget } from "../listener/budget";
import { countByReason } from "../reasons";
import { findContradictions, type PairLabeller } from "./contradictions";
import { gapFill, type ClaimMaker } from "./gapfill";
import { gatherVerified, toCheckClaims, type GatheredClaim, type Gathered, type WritableSection } from "./gather";
import { applyReadThrough, type ReadThroughFn } from "./readthrough";
import { evidenceSection, shippedClaims, unavailableSection, writeSection, brandNamesOf } from "./sections";
import type { Contradiction, Report, SectionId, SectionResult } from "./schema";
import type { ReportStore } from "./store";
import type { SectionWriter } from "./writer";
import type { Judge } from "../ledger/judge";
import { judgeSentences } from "./sentence-judge";
import { writeExperiments, type ExperimentWriter } from "./experiments";
import type { SourceAdapter } from "../listener/sources/types";

/**
 * The report run (R01, 02 5.6): gather verified claims, gap-fill thin sections (capped), write the sections that have data in parallel, the executive
 * insight from what shipped, the contradiction pass, the gaps list, then one read-through. Every section is saved the moment it finishes, so a reader
 * sees it appear; a failed section is named and the report still finishes `done`. Only an unexpected throw outside a section fails the report.
 * The independent writers run through Promise.all inside this one function, each saving its own section (Mastra's `.parallel` is not used). The run
 * itself is started as the one-step `reportRun` workflow (report/workflow.ts, H18), so it has an app.runs row and its spend is tagged to that run.
 */
export type ReportDeps = {
  reports: ReportStore; insights: InsightStore; ledger: LedgerStore;
  briefs: { latest(projectId: string): Promise<Brief | null> };
  writer: SectionWriter; writerModel?: string;
  labeller: PairLabeller; readThrough: ReadThroughFn;
  /** Optional experiments step (brick 10). Absent means the section stays a named gap (`section_not_available`). */
  experimentWriter?: ExperimentWriter;
  /** Optional sentence judge (the Verifier's model). Absent means sentences are not re-read; the real wiring and the eval always set it. */
  sentenceJudge?: Judge;
  /** Optional gap-fill. Absent means off (the live adapter is behind a flag); thin sections then keep their named gaps. */
  gapFill?: { adapter: SourceAdapter; makeClaims: (ctx: { projectId: string; reportId: string; brief: Brief; budget: Budget; signal?: AbortSignal }) => ClaimMaker };
  clock: () => Date;
};
export type ReportInput = {
  projectId: string; insightRunIds: string[]; budget: Budget; reportId?: string; signal?: AbortSignal;
  /** Evaluation only: make this section's writer fail, to prove a failed section does not fail the report. */
  forceFail?: SectionId;
  onSection?: (s: SectionResult) => void;
  /** Returns the cap reason (`monthly_cap`, or `day_cap` / `total_day_cap` when a day cap binds, H21) once a money limit stopped this run: gaps that say "budget" then name the real cause (P07). */
  stoppedBy?: () => string | undefined;
};

const failingWriter: SectionWriter = async () => ({ kind: "answer_error", usage: { inputTokens: 0, outputTokens: 0 } });
const failingExperimentWriter: ExperimentWriter = async () => ({ kind: "answer_error", usage: { inputTokens: 0, outputTokens: 0 } });
const merge = (a: Gathered["sections"], extra: Record<WritableSection, GatheredClaim[]>): Gathered["sections"] => ({ audience: [...a.audience, ...extra.audience], demand_objections: [...a.demand_objections, ...extra.demand_objections] });

export async function runReport(deps: ReportDeps, input: ReportInput): Promise<Report> {
  const { projectId, budget } = input;
  const reportId = input.reportId ?? (await deps.reports.startReport({ projectId, insightRunIds: input.insightRunIds, now: deps.clock() }));
  const counts: Record<string, number> = {};
  const bump = (k: string, n = 1) => { counts[k] = (counts[k] ?? 0) + n; };
  const sections = new Map<SectionId, SectionResult>();
  const save = async (s: SectionResult) => {
    sections.set(s.sectionId, s);
    try { await deps.reports.saveSection(projectId, reportId, s); } catch (e) { logFailure("report.saveSection", e); bump("saveFailed"); }
    input.onSection?.(s);
  };
  const gaps: Gap[] = [];

  try {
    const brief = (await deps.briefs.latest(projectId)) ?? undefined;
    const gathered = await gatherVerified(deps, projectId, input.insightRunIds);
    for (const [k, v] of Object.entries(gathered.counts)) bump(`gather.${k}`, v);
    gaps.push(...gathered.gaps);

    // Named gaps first: they are known from code, so the reader sees them at once.
    await save(unavailableSection("geography"));
    if (!deps.experimentWriter) await save(unavailableSection("experiments"));

    let pool = gathered.sections;
    if (deps.gapFill && brief) {
      const g = await gapFill({ adapter: deps.gapFill.adapter, ledger: deps.ledger, budget, signal: input.signal, makeClaims: deps.gapFill.makeClaims({ projectId, reportId, brief, budget, signal: input.signal }) }, { projectId, brief, sections: pool });
      pool = merge(pool, g.claims);
      gaps.push(...g.gaps);
      for (const [k, v] of Object.entries(g.counts)) bump(`gapfill.${k}`, v);
    }

    const all = [...pool.audience, ...pool.demand_objections];
    const judged = (s: SectionResult) => (deps.sentenceJudge ? judgeSentences({ judge: deps.sentenceJudge, ledger: deps.ledger, budget, signal: input.signal }, projectId, s, all) : s);
    const make = (section: WritableSection) => writeSection({ writer: input.forceFail === section ? failingWriter : deps.writer, budget, signal: input.signal }, section, pool[section], brief, deps.writerModel).then(judged).then(save);
    await Promise.all([make("audience"), make("demand_objections")]);

    // The executive section and the experiments both read only the claims that shipped above, so they run side by side.
    const shippedPool = shippedClaims([...sections.values()], all);
    const executive = async () => {
      const exec = await writeSection({ writer: input.forceFail === "executive" ? failingWriter : deps.writer, budget, signal: input.signal }, "executive", shippedPool, brief, deps.writerModel);
      await save(await judged(exec));
    };
    const experiments = async () => {
      if (!deps.experimentWriter) return;
      const writer = input.forceFail === "experiments" ? failingExperimentWriter : deps.experimentWriter;
      await save(await writeExperiments({ writer, judge: deps.sentenceJudge, ledger: deps.ledger, budget, signal: input.signal }, projectId, shippedPool, brief, deps.writerModel));
    };
    await Promise.all([executive(), experiments()]);
    await save(evidenceSection(all, gaps));

    const shipped = shippedClaims([...sections.values()], all);
    const contra = await findContradictions(deps.labeller, shipped, budget, input.signal);
    const contradictions: Contradiction[] = contra.contradictions;
    bump("contradictions.pairs", contra.pairs); bump("contradictions.found", contradictions.length);
    if (contra.failed) bump("contradictions.failed");

    const rt = await applyReadThrough(deps.readThrough, [...sections.values()], contradictions, { claims: toCheckClaims(all), brandNames: brandNamesOf(brief) }, budget, input.signal);
    for (const [k, v] of Object.entries(rt.counts)) bump(`readthrough.${k}`, v);
    for (const s of rt.sections) if (JSON.stringify(s.sentences) !== JSON.stringify(sections.get(s.sectionId)?.sentences)) await save(s);
    if (rt.status !== "applied") gaps.push({ reason: rt.status === "reverted" ? "readthrough_reverted" : "readthrough_skipped" });

    for (const s of sections.values()) {
      bump(`section.${s.status}`);
      gaps.push(...s.gaps);
      for (const [k, v] of Object.entries(s.dropped)) bump(`dropped.${k}`, v);
    }
    const cause = input.stoppedBy?.();
    if (cause) for (const g of gaps) if (g.reason === "budget") g.reason = cause;
    const spent = budget.spent();
    bump("tokens.in", spent.inputTokens); bump("tokens.out", spent.outputTokens); bump("modelCalls", spent.modelCalls);
    Object.assign(counts, Object.fromEntries(Object.entries(countByReason(gaps.map((g) => g.reason))).map(([k, v]) => [`gap.${k}`, v])));
    await deps.reports.finishReport(projectId, reportId, { status: "done", contradictions, gaps: gaps.slice(0, 200), readthrough: rt.status, counts, costUsd: budget.costUsd(), now: deps.clock() });
  } catch (e) {
    logFailure("report.run", e); // the error name and message are logged by logFailure's own rules; never section text
    await deps.reports.finishReport(projectId, reportId, { status: "failed", contradictions: [], gaps: [{ reason: "section_failed" }], readthrough: "skipped", counts, costUsd: budget.costUsd(), now: deps.clock() }).catch((x) => logFailure("report.finish", x));
  }
  return (await deps.reports.getReport(projectId, reportId))!;
}
