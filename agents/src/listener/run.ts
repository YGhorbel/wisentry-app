import { buildQueries } from "./query";
import { fitHash, type FitContext } from "./classifier";
import { createBudget } from "./budget";
import { classifyAndWrite } from "./classify-write";
import { collect, runKeyOf } from "./collect";
import { DAY_MS, DEFAULT_MAX_AGE_DAYS, bump, type ListenerDeps, type RunState } from "./state";
import type { RunRecord } from "./store";

const usable = (s: string): boolean => s === "observed" || s === "inferred" || s === "confirmed";

export type Prepared = { kind: "duplicate"; runId: string; status: string } | { kind: "ready"; state: RunState };

/** Claims the run for this project, queries, window length and hour. A second fire in the same hour is a duplicate and does nothing. */
export async function prepareRun(deps: ListenerDeps, projectId: string): Promise<Prepared> {
  const now = deps.clock();
  const maxAge = deps.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  const brief = await deps.briefs.latest(projectId);
  const { queries, negatives } = brief ? buildQueries(brief) : { queries: [], negatives: [] };
  const last = await deps.store.lastFinishedWindowEnd(projectId);
  const floor = new Date(now.getTime() - maxAge * DAY_MS);
  const windowFrom = last && last > floor ? last : floor; // a skipped fire leaves `last` old, so the next window widens
  const claim = await deps.store.claimRun({ projectId, runKey: runKeyOf(projectId, queries.map((q) => q.hash), maxAge, now), windowFrom, windowTo: now, now, leaseMs: deps.leaseMs ?? 15 * 60_000 });
  if (claim.kind === "duplicate") return { kind: "duplicate", runId: claim.runId, status: claim.status };

  const fit: FitContext = {
    problem: brief && usable(brief.problem.status) ? brief.problem.value : undefined,
    audience: brief && usable(brief.audience.status) ? brief.audience.value : undefined,
    keywords: brief && usable(brief.keywords.status) && Array.isArray(brief.keywords.value) ? brief.keywords.value : [],
  };
  const state: RunState = { runId: claim.runId, projectId, now, windowFrom, windowTo: now, queries, negatives, fit, budget: createBudget(deps.budget, deps.price), counts: {}, resumed: claim.kind === "resumed" };
  if (claim.kind === "resumed") {
    // Jobs finished by the crashed attempt are skipped; their counts come back from the job records so nothing is counted twice or lost.
    const t = await deps.store.jobTotals(projectId, claim.runId);
    bump(state, "newPosts", t.newRows);
    bump(state, "pagesRead", t.fetched);
    bump(state, "resumedJobs", t.jobs);
  }
  if (queries.length === 0) state.stop = "no_queries";
  return { kind: "ready", state };
}

export async function finishRun(deps: ListenerDeps, st: RunState): Promise<RunRecord> {
  const spent = st.budget.spent();
  const cancelled = st.stop !== undefined;
  await deps.store.finishRun(st.runId, st.projectId, {
    status: cancelled ? "cancelled" : "done", stopReason: st.stop, counts: st.counts, calls: spent.modelCalls + spent.paidCalls,
    inputTokens: spent.inputTokens, outputTokens: spent.outputTokens, costUsd: st.budget.costUsd(),
    quote: { caps: deps.budget, fitHash: fitHash(st.fit).slice(0, 12), queries: st.queries.length }, // numbers and hashes only
    log: Object.entries(st.counts).filter(([, n]) => n > 0).map(([rule, count]) => ({ rule, count })), now: deps.clock(),
  });
  const rec = await deps.store.getRun(st.projectId, st.runId);
  if (!rec) throw new Error("run record missing after finish");
  return rec;
}

/** The whole Listener run as plain code. The workflow calls the same pieces step by step. */
export async function runListener(deps: ListenerDeps, projectId: string): Promise<{ kind: "duplicate"; runId: string; status: string } | { kind: "finished"; run: RunRecord }> {
  const p = await prepareRun(deps, projectId);
  if (p.kind === "duplicate") return p;
  if (!p.state.stop) await collect(deps, p.state);
  if (!p.state.stop || p.state.stop === "budget") await classifyAndWrite(deps, p.state);
  return { kind: "finished", run: await finishRun(deps, p.state) };
}
