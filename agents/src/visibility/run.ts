import type { Leases } from "../lease";
import { DEFAULT_BUDGET, createBudget, type Budget } from "../listener/budget";
import { randomSuffix, sha256 } from "../listener/post";
import type { VisStore } from "./store";
import { TargetError, type AnswerTarget, type AskContext, type RunType } from "./targets";
import { newAnswerId, type Entity, type Prompt, type Settings } from "./types";
import { openProjectBudget, type SpendDeps } from "../spend/project-budget";
import { keepAllowed, type RunClassResolver } from "../registry/classes/run-class";
import { planFingerprint } from "./quote";

/**
 * One visibility run: ask every enabled prompt on every engine a project switched on, store the answers, judge them, rebuild the daily counts.
 * Guarded the way the Listener is: a project lease, a run key (one run per project, day and trigger), a job key per prompt × target × day,
 * a worst-case quote against the run and month caps before anything is asked, and a budget check before every paid call.
 * It logs ids and counts only. Answer text, prompts and brand names never reach a log or a workflow step.
 */
export const WORKFLOW = "visibilityRun";
const LEASE_MS = 15 * 60_000;
const MAX_TEXT = 20_000;

export type VisRunDeps = {
  store: VisStore;
  leases: Leases;
  clock(): Date;
  runType: RunType;
  resolveTargets(engineIds: string[], runType: RunType): { targets: AnswerTarget[]; skipped: Record<string, number> };
  /** Judges this run's pending answers (V2-d). Absent until then; answers stay pending. */
  judgeRun?(projectId: string, runId: string): Promise<void>;
  maxPaidCalls?: number;
  /** Monthly money limits shared by every kind of run (P07), on top of this module's own per-run and per-month caps. */
  spend?: SpendDeps;
  concurrency?: number;
  askTimeoutMs?: number;
  /** C3 (ADR #179): the project's class pack decides which targets may be asked. Left out (tests, scripts) every resolved target runs. */
  classes?: RunClassResolver;
};
/**
 * `wfRunId` (H18): the Mastra run id, written on the run's spend events; left out when the run is not a workflow (runVisibility).
 * `quoteFingerprint` (A7 "Run now"): the confirmed quote's fingerprint; the run stops as `quote_changed`, asking nothing, if its own plan differs.
 */
export type RunInput = { projectId: string; trigger: "schedule" | "manual"; signal?: AbortSignal; wfRunId?: string; quoteFingerprint?: string };
export type RunStatus = "duplicate" | "locked" | "capped" | "done" | "failed" | "cancelled";
export type RunResult = { runId?: string; status: RunStatus; stopReason?: string; counts: Record<string, number>; costUsd: number | null; quoteUsd: number };

type Job = { prompt: Prompt; target: AnswerTarget; jobKey: string };
export type Plan = { refusal?: string; settings: Settings; brand?: Entity; competitors: Entity[]; jobs: Job[]; quoteUsd: number; skipped: Record<string, number> };

const utcDay = (d: Date): string => d.toISOString().slice(0, 10);
const round6 = (n: number): number => Math.round(n * 1e6) / 1e6;
const bump = (c: Record<string, number>, k: string, n = 1) => { c[k] = (c[k] ?? 0) + n; };

/** What a run would ask and the worst-case dollars, without claiming or asking anything. */
export async function planRun(deps: VisRunDeps, projectId: string): Promise<Plan> {
  const settings = await deps.store.getSettings(projectId);
  const day = utcDay(deps.clock());
  const refuse = (refusal: string, extra: Partial<Plan> = {}): Plan => ({ refusal, settings, competitors: [], jobs: [], quoteUsd: 0, skipped: {}, ...extra });
  if (settings.paused) return refuse("paused");
  if (settings.engines.length === 0) return refuse("no_engines");
  const prompts = (await deps.store.listPrompts(projectId)).filter((p) => p.enabled);
  if (prompts.length === 0) return refuse("no_prompts");
  const entities = (await deps.store.listEntities(projectId)).filter((e) => e.enabled);
  const brand = entities.find((e) => e.kind === "brand");
  if (!brand) return refuse("no_brand");
  const resolved = deps.resolveTargets(settings.engines, deps.runType);
  // C3: only the targets the project's class pack allows. A failed class read throws (fail closed, never every engine).
  // C5: a visibility run plans once and never resumes, so it reads the class as it is now (no pack ref); a change applies from the next run.
  const rc = deps.classes ? await deps.classes(projectId, deps.runType) : undefined;
  const pack = rc ? keepAllowed(resolved.targets, (t) => t.id, rc.allowed) : { kept: resolved.targets, dropped: 0 };
  const targets = pack.kept;
  const skipped = pack.dropped > 0 ? { ...resolved.skipped, not_in_pack: (resolved.skipped.not_in_pack ?? 0) + pack.dropped } : resolved.skipped;
  if (targets.length === 0) return refuse("no_engines", { brand, skipped });
  const jobs: Job[] = [];
  for (const prompt of prompts) for (const target of targets) {
    const jobKey = sha256(`${projectId}|${prompt.id}|${target.id}:${target.engineId}|${day}`);
    if (!(await deps.store.jobDone(projectId, jobKey))) jobs.push({ prompt, target, jobKey });
  }
  const quoteUsd = round6(jobs.reduce((s, j) => s + j.target.price.worstUsd, 0));
  const base = { settings, brand, competitors: entities.filter((e) => e.kind === "competitor"), jobs, quoteUsd, skipped };
  if (quoteUsd > settings.maxUsdRun + 1e-9) return { ...base, refusal: "over_quote" };
  const spent = await deps.store.monthSpendUsd(projectId, day.slice(0, 7));
  if (spent + quoteUsd > settings.maxUsdMonth + 1e-9) return { ...base, refusal: "monthly_cap" };
  return base;
}

export type RunState = {
  projectId: string; runId: string; holder: string; plan: Plan; budget: Budget; counts: Record<string, number>; days: Set<string>;
  pb?: { close(): Promise<void>; capped(): boolean; stopReason(): string | undefined }; stop?: "budget" | "lease_lost" | "cancelled" | "auth"; failed: number; signal?: AbortSignal; trigger: RunInput["trigger"];
};
export type Prepared = { kind: "skip"; result: RunResult } | { kind: "go"; state: RunState };

const skipResult = (status: RunStatus, stopReason: string | undefined, plan?: Plan, runId?: string): RunResult => ({
  ...(runId ? { runId } : {}), status, ...(stopReason ? { stopReason } : {}), counts: { ...(plan?.skipped ?? {}), ...(stopReason ? { [stopReason]: 1 } : {}) }, costUsd: null, quoteUsd: plan?.quoteUsd ?? 0,
});

/** Lease, plan and claim. Anything that stops here asked nothing. */
export async function prepareRun(deps: VisRunDeps, input: RunInput): Promise<Prepared> {
  const now = deps.clock();
  const holder = `vh_${randomSuffix()}`;
  if (!(await deps.leases.acquire(input.projectId, WORKFLOW, holder, LEASE_MS, now))) return { kind: "skip", result: skipResult("locked", "locked") };
  const release = () => deps.leases.release(input.projectId, WORKFLOW, holder);
  try {
    const plan = await planRun(deps, input.projectId);
    if (plan.refusal) { await release(); return { kind: "skip", result: skipResult("capped", plan.refusal, plan) }; }
    if (input.quoteFingerprint !== undefined && planFingerprint(plan, deps.runType) !== input.quoteFingerprint) {
      await release();
      return { kind: "skip", result: skipResult("capped", "quote_changed", plan) };
    }
    const claim = await deps.store.claimRun({ projectId: input.projectId, runKey: sha256(`${input.projectId}|${utcDay(now)}|${input.trigger}`), triggeredBy: input.trigger, now });
    if (claim.kind === "duplicate") { await release(); return { kind: "skip", result: skipResult("duplicate", undefined, plan, claim.runId) }; }
    const pb = deps.spend ? await openProjectBudget(deps.spend, { projectId: input.projectId, runKind: "visibility", runId: claim.runId, holdUsd: plan.quoteUsd, ...(input.wfRunId ? { wfRunId: input.wfRunId } : {}) }) : undefined;
    if (pb && !pb.ok) { // the shared monthly limit is spent: the run is recorded as capped, nothing is asked
      await deps.store.finishRun(input.projectId, claim.runId, { status: "capped", stopReason: pb.reason, quote: { usd: plan.quoteUsd, jobs: plan.jobs.length }, costUsd: 0, counts: { [pb.reason]: 1 }, now });
      await release();
      return { kind: "skip", result: skipResult("capped", pb.reason, plan, claim.runId) };
    }
    const budget = createBudget({ ...DEFAULT_BUDGET, maxUsd: plan.settings.maxUsdRun, maxPaidCalls: deps.maxPaidCalls ?? 100 }, undefined, pb?.ok ? pb.budget : undefined);
    return { kind: "go", state: { ...(pb?.ok ? { pb } : {}), projectId: input.projectId, runId: claim.runId, holder, plan, budget, counts: { ...plan.skipped }, days: new Set(), failed: 0, signal: input.signal, trigger: input.trigger } };
  } catch (e) {
    await release().catch(() => {});
    throw e;
  }
}

/** Asks every job, two at a time. A failed job is counted and the run goes on; the run is then "failed" so a retry asks only what is missing. */
export async function askJobs(deps: VisRunDeps, st: RunState): Promise<void> {
  const ctx: AskContext = { brand: st.plan.brand?.name ?? "", competitors: st.plan.competitors.map((c) => c.name) };
  const queue = [...st.plan.jobs];
  let inflightUsd = 0;
  let inflightCalls = 0;
  const worker = async () => {
    for (;;) {
      if (st.stop) return;
      if (st.signal?.aborted) { st.stop = "cancelled"; return; }
      const job = queue.shift();
      if (!job) return;
      if (!(await deps.leases.renew(st.projectId, WORKFLOW, st.holder, LEASE_MS, deps.clock()))) { st.stop = "lease_lost"; return; }
      const worst = job.target.price.worstUsd;
      // Count calls already in flight so the limits hold with two jobs running at once.
      const fits = st.budget.quote("paid", { usd: worst + inflightUsd }) && st.budget.spent().paidCalls + inflightCalls + 1 <= st.budget.caps.maxPaidCalls;
      if (!fits) { bump(st.counts, "budget"); st.stop = "budget"; return; }
      inflightUsd += worst; inflightCalls++;
      bump(st.counts, "asked");
      try {
        const r = await job.target.ask({ text: job.prompt.text, ...(job.prompt.language ? { language: job.prompt.language } : {}), ...(job.prompt.country ? { country: job.prompt.country } : {}) }, ctx, { ...(st.signal ? { signal: st.signal } : {}), ...(deps.askTimeoutMs ? { timeoutMs: deps.askTimeoutMs } : {}) });
        st.budget.spend("paid", { usd: r.costUsd });
        const day = utcDay(deps.clock());
        const text = r.text.trim().slice(0, MAX_TEXT);
        const empty = text === "";
        await deps.store.insertAnswer({
          id: newAnswerId(), projectId: st.projectId, runId: st.runId, promptId: job.prompt.id, engineId: job.target.engineId, surface: job.target.surface, modelVersion: r.modelVersion.slice(0, 80), jobKey: job.jobKey,
          askedAt: deps.clock(), day, status: empty ? "failed" : "ok", ...(empty ? { reasonId: "empty_answer" } : {}), text, textHash: sha256(text),
          citations: r.citations, sources: r.sources, searchQueries: r.searchQueries, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: r.costUsd, judgeStatus: "pending",
        });
        if (empty) bump(st.counts, "empty_answer"); else { bump(st.counts, "ok"); st.days.add(day); }
      } catch (e) {
        st.failed++;
        const kind = e instanceof TargetError ? e.kind : "engine_error";
        bump(st.counts, kind === "engine_timeout" ? "engine_timeout" : "engine_error");
        if (kind === "auth") st.stop = "auth"; // a wrong key fails every call: stop instead of repeating it
      } finally {
        inflightUsd -= worst; inflightCalls--;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, deps.concurrency ?? 2) }, worker));
}

/** Judge, rebuild the daily counts, record the run and give the lease back. */
export async function settleRun(deps: VisRunDeps, st: RunState): Promise<RunResult> {
  try {
    if (st.days.size > 0 && deps.judgeRun && st.stop !== "lease_lost") {
      try { await deps.judgeRun(st.projectId, st.runId); } catch { bump(st.counts, "judge_unavailable"); }
    }
    for (const day of st.days) { try { await deps.store.rebuildDaily(st.projectId, day); } catch { bump(st.counts, "engine_error", 0); } }
    const cost = st.budget.costUsd();
    const capStop = st.stop === "budget" && st.pb?.capped() ? st.pb.stopReason() ?? "monthly_cap" : undefined; // H21: the cap that binds
    if (capStop) st.counts[capStop] = 1;
    const status: RunStatus = st.stop === "cancelled" ? "cancelled" : st.stop === "lease_lost" ? "failed" : st.stop === "budget" ? "capped" : st.failed > 0 ? "failed" : "done";
    const stopReason = st.stop === "auth" ? "engine_error" : capStop ?? st.stop ?? (st.failed > 0 ? "engine_error" : undefined);
    const costUsd = cost === null ? 0 : round6(cost);
    await deps.store.finishRun(st.projectId, st.runId, { status, ...(stopReason ? { stopReason } : {}), quote: { usd: st.plan.quoteUsd, jobs: st.plan.jobs.length }, costUsd, counts: st.counts, now: deps.clock() });
    console.info(JSON.stringify({ event: "vis_run", projectId: st.projectId, runId: st.runId, status, stopReason, asked: st.counts.asked ?? 0, ok: st.counts.ok ?? 0, failed: st.failed, costUsd }));
    return { runId: st.runId, status, ...(stopReason ? { stopReason } : {}), counts: st.counts, costUsd, quoteUsd: st.plan.quoteUsd };
  } finally {
    await st.pb?.close().catch(() => {});
    await deps.leases.release(st.projectId, WORKFLOW, st.holder).catch(() => {});
  }
}

export async function runVisibility(deps: VisRunDeps, input: RunInput): Promise<RunResult> {
  const p = await prepareRun(deps, input);
  if (p.kind === "skip") {
    console.info(JSON.stringify({ event: "vis_run", projectId: input.projectId, status: p.result.status, stopReason: p.result.stopReason }));
    return p.result;
  }
  try { await askJobs(deps, p.state); } catch (e) {
    // An unexpected error (a database failure) must not leave the run "running" with the lease held.
    p.state.stop = p.state.stop ?? "lease_lost";
    bump(p.state.counts, "engine_error");
    await settleRun(deps, p.state).catch(() => {});
    throw e;
  }
  return settleRun(deps, p.state);
}
