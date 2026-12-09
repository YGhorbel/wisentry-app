import type { Agent } from "@mastra/core/agent";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import type { Brief } from "../brief/schema";
import { logFailure } from "../brief/log";
import { EmbedStatusSchema, embedStatusOf, type Embedder, type EmbedStatus } from "../ledger/embed";
import type { Judge } from "../ledger/judge";
import type { EmbedSpace } from "../ledger/space";
import type { LedgerStore } from "../ledger/store";
import { createBudget, type Budget, type Price } from "../listener/budget";
import type { ListenerStore } from "../listener/store";
import type { InsightAgents } from "./agents";
import { gatherCandidates } from "./candidates";
import { clusterEvidence, minSimFromEnv, prepareEmbeddings } from "./cluster";
import { labelTheme } from "./label";
import { briefBlock, defang, quoteBlock } from "./prompt";
import { mineQuotes, shortlist } from "./quotes";
import { quoteInsightRun, type ModeCaps } from "./quote";
import { runMode, type ModeResult } from "./run";
import { newThemeId, type Gap, type Insight, type InsightMode, type Theme } from "./schema";
import type { InsightStore } from "./store";
import { isCapReason, openProjectBudget, type SpendDeps } from "../spend/project-budget";
import { Detail, Resume } from "../inbox/schema";
import type { InboxStore } from "../inbox/store";
import { RunClassError, type RunClassResolver } from "../registry/classes/run-class";
import type { RegistryRunType } from "../registry/schema";
import { INSIGHT_TOOL_IDS } from "./tools";

/**
 * One workflow per mode (02-agent-design.md 5.5). Steps pass ids and numbers only: traces store step input and output, and evidence text,
 * labels and Brief values must not land there. Run state (budget, themes, quotes) lives in the closure keyed by run id; a crash leaves the
 * run `running` and a new fire starts a fresh run (insight runs are on demand, not scheduled).
 */
export type InsightWorkflowDeps = {
  ledger: LedgerStore;
  listener: Pick<ListenerStore, "signals">;
  briefs: { latest(projectId: string): Promise<Brief | null> };
  embedder?: Embedder;
  /** Why there is no embedder (A5), reported as `embeddings` on the result. */
  embedStatus?: EmbedStatus;
  /** The space the mode embeds in, also when there is no embedder (the monitor themes vectors already stored in it). */
  embedSpace?: EmbedSpace;
  insights: InsightStore;
  agents: InsightAgents;
  labeller: Agent;
  miner: Agent;
  judge: Judge;
  clock: () => Date;
  caps: (mode: InsightMode) => ModeCaps;
  price?: Price;
  minSim?: number;
  /** Monthly money limits (P07). Without it a run only has its own caps, as in tests. */
  spend?: SpendDeps;
  /** The approval inbox (P10). When set, the explore quote also becomes an inbox item. */
  inbox?: InboxStore;
  /** C3: what the project's class pack allows. When set, the explore agent gets only the allowed tools; the server always passes it. */
  classes?: RunClassResolver;
  /** The registry run type the pack is read for (default internal_test, the only paid insight runs today). */
  runType?: RegistryRunType;
};

const Input = z.object({ projectId: z.string().min(1).max(200) });
const Mid = z.object({ projectId: z.string(), runId: z.string(), skip: z.boolean() });
const Result = z.object({
  runId: z.string(),
  status: z.enum(["done", "cancelled", "failed"]),
  stopReason: z.string().optional(),
  counts: z.record(z.string(), z.number()),
  insightIds: z.array(z.string()),
  gapCount: z.number(),
  /** A5: whether the run had embeddings (clustering, semantic search), and why not. */
  embeddings: EmbedStatusSchema,
  calls: z.number(), inputTokens: z.number(), outputTokens: z.number(), costUsd: z.number().nullable(),
});
export type InsightResult = z.infer<typeof Result>;

const FLAT_QUOTES = 40;
/** Only short strings, numbers and booleans from a quote reach an inbox item: ids and amounts, never text. */
const numbersOf = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([k, v]) => k.length <= 40 && (typeof v === "number" || typeof v === "boolean" || (typeof v === "string" && v.length <= 40))).map(([k, v]) => [k, v as string | number | boolean]));
class SkipRun extends Error {}
/** Dollars held in the monthly record for one insight run (SPEND_HOLD_USD_INSIGHT). */
const insightHoldUsd = (env: Record<string, string | undefined> = process.env): number => { const n = Number(env.SPEND_HOLD_USD_INSIGHT); return env.SPEND_HOLD_USD_INSIGHT?.trim() && Number.isFinite(n) && n > 0 ? n : 0.4; };
type Packed = { evidenceId: string; quote: string };
type State = {
  projectId: string; runId: string; mode: InsightMode; budget: Budget; caps: ModeCaps;
  counts: Record<string, number>; gaps: Gap[]; candidates: string[];
  themes: Theme[]; packed: Map<string, Packed[]>; shortlists: Map<string, Array<{ id: string; quote: string }>>; result?: ModeResult; failed?: string; skipReason?: string;
  /** The run's slice of the monthly limit, closed in finalize. */
  pb?: { close(): Promise<void>; capped(): boolean; stopReason(): string | undefined };
};
const bump = (st: State, k: string, n = 1): void => { st.counts[k] = (st.counts[k] ?? 0) + n; };

async function finalize(deps: InsightWorkflowDeps, st: State, extra?: { stopReason?: string }): Promise<InsightResult> {
  const insights: Insight[] = st.result?.insights ?? [];
  const rc = st.result?.counts;
  const capStop = isCapReason(st.skipReason) ? st.skipReason : undefined; // H20: a day cap stops the run the same way as a month cap
  const stopReason = st.failed ? st.failed : extra?.stopReason ?? capStop ?? (st.result?.stopReason === "budget" && st.pb?.capped() ? st.pb.stopReason() ?? "monthly_cap" : st.result?.stopReason)
    ?? (rc?.answerError ? "answer_error" : rc?.answerFallback ? "answer_fallback" : rc?.guardBlocked ? "guard_blocked" : undefined);
  // guard_blocked is the designed fail-closed outcome (the run is done, with a reason); an unusable or failed answer is a failed run.
  const status: InsightResult["status"] = st.failed || stopReason === "answer_error" || stopReason === "answer_fallback" ? "failed" : stopReason === "budget" || stopReason === "quote_declined" || stopReason === "not_in_pack" || isCapReason(stopReason) ? "cancelled" : "done";
  const gaps = [...st.gaps, ...(st.result?.gaps ?? [])];
  const counts = { ...st.counts, ...Object.fromEntries(Object.entries(st.result?.counts ?? {})) };
  const spent = st.budget.spent();
  const open = await deps.insights.getRun(st.projectId, st.runId);
  if (open && open.status !== "running" && open.status !== "suspended") throw new Error("run is already finished"); // never overwrite a finished run's insights
  const finish = (s: InsightResult["status"], reason: string | undefined) => deps.insights.finishRun(st.projectId, st.runId, {
    status: s, stopReason: reason, counts, calls: spent.modelCalls, inputTokens: spent.inputTokens, outputTokens: spent.outputTokens, costUsd: st.budget.costUsd(), gaps, now: deps.clock(),
  });
  try {
    if (insights.length) await deps.insights.saveInsights(st.projectId, st.runId, insights);
    await finish(status, stopReason);
    await st.pb?.close();
  } catch (e) {
    await st.pb?.close().catch(() => {});
    // A store error here must not leave the run `running` for ever: record it as failed (best effort), then raise.
    const cls = logFailure("insights.finalize", e) || "finalize_error";
    await finish("failed", cls).catch((e2) => logFailure("insights.finalize.fallback", e2));
    throw e;
  }
  return { runId: st.runId, status, stopReason, counts, insightIds: insights.map((i) => i.id), gapCount: gaps.length, embeddings: embedStatusOf(deps), calls: spent.modelCalls, inputTokens: spent.inputTokens, outputTokens: spent.outputTokens, costUsd: st.budget.costUsd() };
}

/**
 * C3: the explore tools the project's class allows, counting each dropped one. Undefined (no resolver) keeps them all. A read error throws.
 * C4: `packRef` is the ref the run started under (app.runs.pack_ref), so a run approved after a class change keeps its first pack.
 */
async function packTools(deps: InsightWorkflowDeps, st: State, packRef?: string): Promise<string[] | undefined> {
  if (!deps.classes) return undefined;
  const { allowed } = await deps.classes(st.projectId, deps.runType ?? "internal_test", packRef ? { packRef } : undefined);
  for (const id of INSIGHT_TOOL_IDS) if (!allowed.has(id)) { bump(st, "not_in_pack"); bump(st, `not_in_pack@${id}`); }
  return INSIGHT_TOOL_IDS.filter((id) => allowed.has(id));
}

async function briefText(deps: InsightWorkflowDeps, projectId: string): Promise<string> {
  const b = await deps.briefs.latest(projectId);
  return b ? briefBlock(b) : "<brief>\n(no brief yet)\n</brief>";
}

const themeBlock = (t: Theme, packed: Packed[]): string =>
  `<theme id="${t.id}" label="${(t.label ?? "unlabelled").replace(/["\n]/g, "")}">\n${packed.map((q) => quoteBlock({ id: q.evidenceId, quote: q.quote })).join("\n")}\n</theme>`;

const TASK: Record<Exclude<InsightMode, "explore">, string> = {
  segments: "Write the audience segment claims the quotes support.",
  objections: "Write the objection claims the quotes support.",
};

function themedWorkflow(mode: Exclude<InsightMode, "explore">, deps: InsightWorkflowDeps, rec?: RunRecordDeps) {
  const states = new Map<string, State>();
  const get = (id: string): State => { const s = states.get(id); if (!s) throw new Error("run state missing"); return s; };
  /** An unexpected throw fails the run on the record and skips the remaining steps; it never looks like an empty result. */
  const guarded = async (st: State, step: string, fn: () => Promise<void>): Promise<void> => {
    if (st.failed || st.skipReason) return;
    try { await fn(); } catch (e) { st.failed = logFailure(`insights.${mode}.${step}`, e) || "step_error"; }
  };

  const start = createStep({
    id: "start", inputSchema: Input, outputSchema: Mid,
    execute: async ({ inputData, runId: wfRunId }) => {
      const caps = deps.caps(mode);
      const projectId = inputData.projectId;
      const now = deps.clock();
      const pb = deps.spend ? await openProjectBudget(deps.spend, { projectId, runKind: `insight_${mode}`, runId: `ins-${crypto.randomUUID()}`, holdUsd: insightHoldUsd(), wfRunId }) : undefined; // H18: the Mastra run id tags the spend
      const budget = createBudget(caps.budget, deps.price, pb?.ok ? pb.budget : undefined);
      const st: State = { projectId, runId: "", mode, budget, caps, counts: { themes: 0 }, gaps: [], candidates: [], themes: [], packed: new Map(), shortlists: new Map(), ...(pb?.ok ? { pb } : {}) };
      if (pb && !pb.ok) { st.skipReason = pb.reason; st.gaps.push({ reason: pb.reason }); }
      let quote: unknown = null;
      try {
        if (st.skipReason) throw new SkipRun();
        const c = await gatherCandidates({ ledger: deps.ledger, listener: deps.listener, briefs: deps.briefs, embedder: deps.embedder, budget }, projectId, mode, caps.itemCap, budget);
        st.candidates = c.ids; st.counts.candidates = c.ids.length; st.counts.withheld = c.withheld;
        if (c.note) { bump(st, `search:${c.note}`); st.gaps.push({ reason: `search_${c.note}` }); }
        quote = quoteInsightRun(mode, caps, c.ids.length, !!deps.embedder, deps.price);
      } catch (e) { if (!(e instanceof SkipRun)) st.failed = logFailure(`insights.${mode}.start`, e) || "step_error"; }
      st.runId = await deps.insights.startRun({ projectId, mode, quote, now });
      if (!st.failed && !st.skipReason && st.candidates.length === 0) { st.skipReason = "no_evidence"; st.gaps.push({ reason: "no_evidence" }); }
      states.set(st.runId, st);
      return { projectId, runId: st.runId, skip: !!st.skipReason };
    },
  });

  const themes = createStep({
    id: "themes", inputSchema: Mid, outputSchema: Mid,
    execute: async ({ inputData, abortSignal }) => {
      const st = get(inputData.runId);
      await guarded(st, "themes", async () => {
        let ready = false;
        let why = "embed_failed";
        try {
          const prep = await prepareEmbeddings({ ledger: deps.ledger, embedder: deps.embedder, budget: st.budget }, st.projectId);
          st.counts.embedded = prep.embedded;
          ready = !prep.skipped;
          if (prep.reason) why = prep.reason;
        } catch (e) { logFailure(`insights.${mode}.embed`, e); bump(st, "embedFailed"); }
        if (!ready) { bump(st, "clusteringSkipped"); st.gaps.push({ reason: `clustering_skipped_${why}` }); return; }
        const { clusters, unclustered } = await clusterEvidence(deps.ledger, st.projectId, st.candidates, { maxClusters: st.caps.maxClusters, minSim: deps.minSim ?? minSimFromEnv(process.env, deps.embedder?.space ?? deps.embedSpace) });
        st.counts.unclustered = unclustered;
        if (clusters.length === 0) { bump(st, "clusteringSkipped"); st.gaps.push({ reason: "clustering_skipped_no_clusters" }); return; }
        for (const cluster of clusters) {
          const short = await shortlist(deps.ledger, st.projectId, cluster, 8);
          const label = await labelTheme(deps.labeller, { id: "-", quotes: short }, { projectId: st.projectId, budget: st.budget, signal: abortSignal });
          if (label.kind === "dropped") bump(st, `labelDropped:${label.rule}`);
          const id = newThemeId();
          st.shortlists.set(id, short);
          st.themes.push({ id, projectId: st.projectId, runId: st.runId, label: label.kind === "ok" ? label.label : undefined, evidenceIds: cluster.slice(0, 40), size: cluster.length });
        }
        st.counts.themes = st.themes.length;
        await deps.insights.saveThemes(st.projectId, st.runId, st.themes);
      });
      return inputData;
    },
  });

  const quotes = createStep({
    id: "quotes", inputSchema: Mid, outputSchema: Mid,
    execute: async ({ inputData, abortSignal }) => {
      const st = get(inputData.runId);
      await guarded(st, "quotes", async () => {
        for (const t of st.themes) {
          const short = st.shortlists.get(t.id) ?? [];
          const r = await mineQuotes(deps.miner, deps.ledger, st.projectId, short, st.budget, abortSignal);
          if (r.fallback) bump(st, `quoteFallback:${r.fallback}`);
          for (const d of r.dropped) bump(st, `quoteDropped:${d.rule}`, d.n);
          st.packed.set(t.id, r.quotes);
        }
      });
      return inputData;
    },
  });

  const generate = createStep({
    id: "generate", inputSchema: Mid, outputSchema: Mid,
    execute: async ({ inputData, abortSignal }) => {
      const st = get(inputData.runId);
      await guarded(st, "generate", async () => {
        let body: string;
        if (st.themes.length > 0) {
          body = st.themes.map((t) => themeBlock(t, st.packed.get(t.id) ?? [])).join("\n\n");
        } else {
          const rows = await deps.ledger.getEvidence(st.projectId, st.candidates.slice(0, FLAT_QUOTES));
          body = `<theme id="none" label="ungrouped evidence">\n${st.candidates.slice(0, FLAT_QUOTES).flatMap((id) => (rows.has(id) ? [quoteBlock({ id, quote: rows.get(id)!.quote })] : [])).join("\n")}\n</theme>`;
        }
        const prompt = `${await briefText(deps, st.projectId)}\n\n${body}\n\n${TASK[mode]}`;
        st.result = await runMode({ ledger: deps.ledger, agents: deps.agents, judge: deps.judge, clock: deps.clock }, { projectId: st.projectId, runId: st.runId, mode, prompt, budget: st.budget, themes: st.themes, signal: abortSignal });
      });
      return inputData;
    },
  });

  const finish = createStep({
    id: "finish", inputSchema: Mid, outputSchema: Result,
    execute: async ({ inputData }) => {
      const st = get(inputData.runId);
      try { return await finalize(deps, st); } finally { states.delete(inputData.runId); }
    },
  });

  return createWorkflow({ id: mode === "segments" ? "insightSegments" : "insightObjections", inputSchema: Input, outputSchema: Result, options: runRecordOptions(rec, { runKind: `insight_${mode}`, trigger: "founder" }) })
    .then(start).then(themes).then(quotes).then(generate).then(finish).commit();
}

const ExploreResume = z.object({ approve: z.boolean() });
const ExploreSuspend = z.object({ runId: z.string(), quote: z.record(z.string(), z.unknown()), gate: z.literal("quote"), detail: Detail, resume: Resume });

function exploreWorkflow(deps: InsightWorkflowDeps, rec?: RunRecordDeps) {
  const mode = "explore" as const;
  const quoteStep = createStep({
    id: "quote", inputSchema: Input, outputSchema: Mid, resumeSchema: ExploreResume, suspendSchema: ExploreSuspend,
    execute: async ({ inputData, resumeData, suspendData, suspend, runId: workflowRunId }) => {
      const projectId = inputData.projectId;
      if (!resumeData) {
        const caps = deps.caps(mode);
        const n = (await deps.ledger.searchEvidence(projectId, { k: 150, kinds: ["observed", "inferred"] })).length;
        const quote = quoteInsightRun(mode, caps, n, !!deps.embedder, deps.price);
        const runId = await deps.insights.startRun({ projectId, mode, quote, status: "suspended", now: deps.clock() });
        // P4: the wait is `{gate, detail, resume}`, and the same three fields are an inbox item the founder can answer after a restart.
        const gate = { gate: "quote" as const, detail: numbersOf({ mode: mode as string, ...(quote as unknown as Record<string, unknown>) }), resume: { kind: "workflow" as const, workflowId: "insightExplore", runId: workflowRunId, stepId: "quote", actions: ["approve" as const, "decline" as const] } };
        await deps.inbox?.open({ projectId, runKind: "insight_explore", runId, now: deps.clock(), ...gate });
        return await suspend({ runId, quote: quote as unknown as Record<string, unknown>, ...gate });
      }
      const runId = suspendData?.runId;
      if (!runId) throw new Error("explore resumed without a run");
      if (!resumeData.approve) {
        const caps = deps.caps(mode);
        const st: State = { projectId, runId, mode, budget: createBudget(caps.budget, deps.price), caps, counts: {}, gaps: [], candidates: [], themes: [], packed: new Map(), shortlists: new Map() };
        await finalize(deps, st, { stopReason: "quote_declined" });
        return { projectId, runId, skip: true };
      }
      await deps.insights.setRunStatus(projectId, runId, "running");
      return { projectId, runId, skip: false };
    },
  });

  const explore = createStep({
    id: "explore", inputSchema: Mid, outputSchema: Result,
    execute: async ({ inputData, abortSignal, runId: wfRunId }) => {
      const { projectId, runId } = inputData;
      const caps = deps.caps(mode);
      const pb = deps.spend && !inputData.skip ? await openProjectBudget(deps.spend, { projectId, runKind: "insight_explore", runId, holdUsd: insightHoldUsd(), wfRunId }) : undefined; // H18: the Mastra run id tags the spend
      const st: State = { projectId, runId, mode, budget: createBudget(caps.budget, deps.price, pb?.ok ? pb.budget : undefined), caps, counts: {}, gaps: [], candidates: [], themes: [], packed: new Map(), shortlists: new Map(), ...(pb?.ok ? { pb } : {}) };
      if (pb && !pb.ok) { st.skipReason = pb.reason; st.gaps.push({ reason: pb.reason }); return finalize(deps, st); }
      if (inputData.skip) {
        const run = await deps.insights.getRun(projectId, runId);
        if (!run) throw new Error("run not found");
        return { runId, status: run.status === "done" || run.status === "failed" ? run.status : "cancelled" as const, stopReason: run.stopReason, counts: run.counts, insightIds: [], gapCount: run.gaps.length, embeddings: embedStatusOf(deps), calls: run.calls, inputTokens: run.inputTokens, outputTokens: run.outputTokens, costUsd: run.costUsd };
      }
      // Only an approved run may spend (the quote step moves it from suspended to running): a replayed or time-travelled step cannot skip the quote.
      const current = await deps.insights.getRun(projectId, runId);
      if (current?.status !== "running") throw new Error("explore run was not approved");
      try {
        const startedUnder = rec && deps.classes ? (await rec.store.get(projectId, wfRunId))?.packRef : undefined; // a read error fails closed below
        const tools = await packTools(deps, st, startedUnder);
        if (tools?.length === 0) return finalize(deps, st, { stopReason: "not_in_pack" }); // no tool left: nothing to explore with, no spend
        const prompt = `${await briefText(deps, projectId)}\n\nExplore the evidence with your tools and write the claims it supports.`;
        st.result = await runMode({ ledger: deps.ledger, agents: deps.agents, judge: deps.judge, clock: deps.clock }, { projectId, runId, mode, prompt, budget: st.budget, signal: abortSignal, ...(tools ? { tools } : {}) });
      } catch (e) {
        const cls = logFailure("insights.explore", e) || "step_error";
        st.failed = e instanceof RunClassError && e.code === "pack_stale" ? "pack_stale" : cls; // C5: a readable stop, not an error class name
      }
      return finalize(deps, st);
    },
  });

  return createWorkflow({ id: "insightExplore", inputSchema: Input, outputSchema: Result, options: runRecordOptions(rec, { runKind: "insight_explore", trigger: "founder" }) }).then(quoteStep).then(explore).commit();
}

export function createInsightWorkflows(deps: InsightWorkflowDeps, rec?: RunRecordDeps) {
  return {
    insightSegments: themedWorkflow("segments", deps, rec),
    insightObjections: themedWorkflow("objections", deps, rec),
    insightExplore: exploreWorkflow(deps, rec),
  };
}
export type InsightWorkflows = ReturnType<typeof createInsightWorkflows>;
