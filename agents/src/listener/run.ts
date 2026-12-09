import { logFailure } from "../brief/log";
import { buildQueries } from "./query";
import { fitHash, type FitContext } from "./classifier";
import { effectivePageCap } from "../crawl-cap";
import { createBudget, type Budget } from "./budget";
import { openProjectBudget } from "../spend/project-budget";
import { classifyAndWrite } from "./classify-write";
import { collect, runKeyOf } from "./collect";
import { DAY_MS, DEFAULT_LEASE_MS, DEFAULT_MAX_AGE_DAYS, DEFAULT_MAX_RUNS_PER_DAY, FAILURE_KEYS, bump, type ListenerDeps, type RunState } from "./state";
import type { RunRecord } from "./store";

const usable = (s: string): boolean => s === "observed" || s === "inferred" || s === "confirmed";

export type Prepared = { kind: "duplicate"; runId: string; status: string } | { kind: "capped" } | { kind: "ready"; state: RunState };

/**
 * Claims the run for this project, queries, window length and hour. A second fire in the same hour is a duplicate and does nothing.
 * `wfRunId` (H18) is the Mastra run id, written on the run's spend events; left out when the run is not a workflow (runListener).
 */
export async function prepareRun(deps: ListenerDeps, projectId: string, wfRunId?: string): Promise<Prepared> {
  // C3: the class is read before the claim, so a failed read claims nothing and runs nothing (fail closed, never the full source list).
  // C5: a Listener run has no approval to wait on, so it never resumes: it reads the class as it is now (no pack ref), and a class change
  // applies from the next run.
  const rc = deps.classes ? await deps.classes(projectId, deps.runType ?? "internal_test") : undefined;
  // Q5: the crawl cap setting is read before the claim too (a failed read claims nothing); it only ever lowers the page budget.
  const maxPages = deps.pageCap ? effectivePageCap(await deps.pageCap(projectId), deps.budget.maxPages) : deps.budget.maxPages;
  const now = deps.clock();
  const maxAge = deps.maxAgeDays ?? DEFAULT_MAX_AGE_DAYS;
  const brief = await deps.briefs.latest(projectId);
  const { queries, negatives } = brief ? buildQueries(brief, { perSource: deps.queriesPerSource, plain: deps.plainQueries }) : { queries: [], negatives: [] };
  const last = await deps.store.lastFinishedWindowEnd(projectId);
  const floor = new Date(now.getTime() - maxAge * DAY_MS);
  const windowFrom = last && last > floor ? last : floor; // a skipped fire leaves `last` old, so the next window widens

  // Every new hour bucket or Brief change is a new run key, so a hard daily brake stands between a noisy trigger and the budget.
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const today = await deps.store.costPerDay(projectId, dayStart, new Date(dayStart.getTime() + DAY_MS));
  const runKey = runKeyOf(projectId, queries.map((q) => q.hash), maxAge, now);
  if ((today[0]?.runs ?? 0) >= (deps.maxRunsPerDay ?? DEFAULT_MAX_RUNS_PER_DAY)) {
    console.warn(JSON.stringify({ level: "warn", step: "listener.capped", rule: "daily_run_cap" })); // ids and rule names only
    return { kind: "capped" };
  }

  const claim = await deps.store.claimRun({ projectId, runKey, windowFrom, windowTo: now, now, leaseMs: deps.leaseMs ?? DEFAULT_LEASE_MS });
  if (claim.kind === "duplicate") return { kind: "duplicate", runId: claim.runId, status: claim.status };

  const fit: FitContext = {
    problem: brief && usable(brief.problem.status) ? brief.problem.value : undefined,
    audience: brief && usable(brief.audience.status) ? brief.audience.value : undefined,
    keywords: brief && usable(brief.keywords.status) && Array.isArray(brief.keywords.value) ? brief.keywords.value : [],
  };
  const pb = deps.spend ? await openProjectBudget(deps.spend, { projectId, runKind: "listener", runId: `${claim.runId}:${claim.attempt}`, holdUsd: listenerHoldUsd(), linkup: true, ...(wfRunId ? { wfRunId } : {}) }) : undefined;
  const parent = pb?.ok ? (deps.parentBudget ? both(deps.parentBudget, pb.budget) : pb.budget) : deps.parentBudget;
  const state: RunState = { runId: claim.runId, projectId, now, windowFrom, windowTo: now, queries, negatives, fit, budget: createBudget({ ...deps.budget, maxPages }, deps.price, parent), counts: {}, attempt: claim.attempt, resumed: claim.kind === "resumed", ...(pb?.ok ? { pb } : {}), ...(rc ? { allowed: rc.allowed } : {}) };
  if (pb && !pb.ok) { state.stop = pb.reason; bump(state, pb.reason); } // refused by the monthly limit: the run ends cancelled with the reason, nothing is fetched or paid
  if (claim.kind === "resumed") {
    // Jobs finished by the crashed attempt are skipped; their counts come back from the job records so nothing is counted twice or lost.
    // The budget is per attempt (tokens of the crashed attempt are not restored).
    const t = await deps.store.jobTotals(projectId, claim.runId);
    bump(state, "newPosts", t.newRows);
    bump(state, "pagesRead", t.fetched);
    bump(state, "resumedJobs", t.jobs);
  }
  if (queries.length === 0 && !state.stop) state.stop = "no_queries";
  return { kind: "ready", state };
}

/** An unexpected throw in a step is recorded on the state; the run is finished as failed (resumable) instead of staying 'running'. */
async function guarded(step: string, st: RunState, fn: () => Promise<void>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    st.failed = logFailure(`listener.${step}`, e);
    st.stop = "error";
  }
}
export const runCollect = (deps: ListenerDeps, st: RunState): Promise<void> => (st.stop ? Promise.resolve() : guarded("collect", st, () => collect(deps, st)));
export const runClassify = (deps: ListenerDeps, st: RunState): Promise<void> =>
  !st.stop || st.stop === "budget" ? guarded("classify", st, () => classifyAndWrite(deps, st)) : Promise.resolve();

/**
 * Writes the result. Status: failed when a step threw or any failure counter is set (the window does not advance past lost work, and the
 * same hour's re-fire resumes it); cancelled when the run was stopped on purpose (budget, 401/402, no queries); done otherwise.
 * Returns undefined when another attempt took the run over: nothing is written.
 */
export async function finishRun(deps: ListenerDeps, st: RunState): Promise<RunRecord | undefined> {
  if (st.leaseLost) { await st.pb?.close(); return undefined; }
  if (st.stop === "budget" && st.pb?.capped()) st.stop = st.pb.stopReason() ?? "monthly_cap"; // H21: the cap that binds
  const spent = st.budget.spent();
  const failures = FAILURE_KEYS.reduce((n, k) => n + (st.counts[k] ?? 0), 0);
  const status = st.failed || failures > 0 ? "failed" : st.stop ? "cancelled" : "done";
  const stopReason = st.failed ? `error:${st.failed}` : st.stop ?? (failures > 0 ? "partial_failures" : undefined);
  const wrote = await deps.store.finishRun(st.runId, st.projectId, st.attempt, {
    status, stopReason, counts: st.counts, calls: spent.modelCalls + spent.paidCalls,
    inputTokens: spent.inputTokens, outputTokens: spent.outputTokens, costUsd: st.budget.costUsd(),
    quote: { caps: deps.budget, fitHash: fitHash(st.fit).slice(0, 12), queries: st.queries.length }, // numbers and hashes only
    log: Object.entries(st.counts).filter(([, n]) => n > 0).map(([rule, count]) => ({ rule, count })), now: deps.clock(),
  });
  await st.pb?.close();
  if (!wrote) return undefined;
  return deps.store.getRun(st.projectId, st.runId);
}

export type RunOutcome = { kind: "duplicate"; runId: string; status: string } | { kind: "capped" } | { kind: "lost" } | { kind: "finished"; run: RunRecord };
/** The whole Listener run as plain code. The workflow calls the same pieces step by step. */
export async function runListener(deps: ListenerDeps, projectId: string): Promise<RunOutcome> {
  const p = await prepareRun(deps, projectId);
  if (p.kind !== "ready") return p;
  await runCollect(deps, p.state);
  await runClassify(deps, p.state);
  const run = await finishRun(deps, p.state);
  return run ? { kind: "finished", run } : { kind: "lost" };
}

/** Dollars held in the monthly record for one Listener run (SPEND_HOLD_USD_LISTENER). */
const listenerHoldUsd = (env: Record<string, string | undefined> = process.env): number => { const n = Number(env.SPEND_HOLD_USD_LISTENER); return env.SPEND_HOLD_USD_LISTENER?.trim() && Number.isFinite(n) && n > 0 ? n : 0.5; };
/** Two outer ceilings (the eval's total and the monthly limit) checked and charged together. */
const both = (a: Budget, b: Budget): Budget => ({ ...a, quote: (k, e) => a.quote(k, e) && b.quote(k, e), spend: (k, e) => { a.spend(k, e); b.spend(k, e); } });
