import { logFailure } from "../brief/log";
import { prepareEmbeddings } from "../insights/cluster";
import { embedStatusOf, type Embedder, type EmbedStatus } from "../ledger/embed";
import type { EmbedSpace } from "../ledger/space";
import type { LedgerStore } from "../ledger/store";
import type { Leases } from "../lease";
import { createBudget, type Budget, type Price, type RunBudget } from "../listener/budget";
import { openProjectBudget, type SpendDeps } from "../spend/project-budget";
import type { VisStore } from "../visibility/store";
import { rebuildObservations, type ObservationStore } from "./observations";
import { daysBetween, evaluateTheme } from "./rules";
import { newMonitorRunId, type AlertRow, type AlertRule, type MonitorStore, type NumberMap, type Snapshot, type SubjectKind } from "./run-store";
import type { ThemeStore } from "./store";
import { thresholdsFromEnv, type Thresholds } from "./thresholds";
import { assignToThemes } from "./themes";
import { evaluateVisibility } from "./vis-rules";

/**
 * Step J-d: one monitor run for one project and one day. It reads what the Listener and the visibility runs already stored, puts new evidence into
 * themes, counts them per day, applies the trend rules, compares the result with the previous run's snapshot, and raises an alert only where
 * something changed. Single pass (P4): it never starts a Listener, insight or visibility run and calls no model except the cheap theme labeller.
 * Guards: a project lease, one run per project and day, the monthly spend record, a cooldown per (subject, rule) and a cap on inbox alerts.
 * Logs and the run record carry ids and counts only.
 */
export const WORKFLOW = "monitorRun";
const LEASE_MS = 15 * 60_000;
const EVIDENCE_PER_RUN = 300;
const MAX_ALERT_EVIDENCE = 10;
/** Rules that go to the approval inbox (founder decision 2026-11-16). The others are counted on the dashboard only. */
export const INBOX_RULES: readonly AlertRule[] = ["competitor_event", "visibility_drop", "theme_recurring"];
const PRIORITY: AlertRule[] = ["competitor_event", "visibility_drop", "theme_recurring", "theme_growing", "competitor_entered"];

export const MONITOR_BUDGET: RunBudget = { maxModelCalls: 20, maxInputTokens: 50_000, maxOutputTokens: 10_000, maxPages: 0, maxPaidCalls: 0, maxEmbedTexts: EVIDENCE_PER_RUN, maxUsd: 0 };
/** Dollars held in the monthly record for one monitor run (SPEND_HOLD_USD_MONITOR). */
export const monitorHoldUsd = (env: Record<string, string | undefined> = process.env): number => { const n = Number(env.SPEND_HOLD_USD_MONITOR); return env.SPEND_HOLD_USD_MONITOR?.trim() && Number.isFinite(n) && n > 0 ? n : 0.05; };

export type Candidate = { rule: AlertRule; subjectKind: SubjectKind; subjectId: string; before: NumberMap; after: NumberMap; evidenceIds: string[]; /** Raised once ever (a market event): skipped silently when the subject already has an alert. */ once?: boolean };

export type MonitorDeps = {
  ledger: LedgerStore; themes: ThemeStore; obs: ObservationStore; store: MonitorStore;
  vis: Pick<VisStore, "readRollups" | "listEntities">;
  leases: Leases; clock(): Date;
  /** Evidence ids that have a stored vector in this space and belong to no theme yet, oldest first (community posts only). */
  pending(projectId: string, limit: number, space?: EmbedSpace): Promise<string[]>;
  embedder?: Embedder;
  /** Why there is no embedder (A5), reported as `embeddings` on the result. */
  embedStatus?: EmbedStatus;
  /** The space this mode would embed in when there is no embedder: vectors already stored in it can still be themed. */
  embedSpace?: EmbedSpace;
  /** Names a new theme from its evidence. Absent: new themes stay unnamed. */
  nameTheme?(a: { projectId: string; evidenceIds: string[]; budget: Budget }): Promise<string | undefined>;
  spend?: SpendDeps; price?: Price; thresholds?: Thresholds;
  /** Market events since the last alert (J-f). */
  events?(projectId: string, today: string): Promise<Candidate[]>;
  /** Reads the project's cleared feeds and stores the events they name (J-f). Absent: no feed is read. A failure is counted and never stops the run. */
  ingest?(projectId: string): Promise<{ counts: Record<string, number> }>;
  /** Opens an inbox item for an alert that was routed (J-e). Must be idempotent. */
  route?(alert: AlertRow): Promise<void>;
  /** A scheduled run asks this first: false (the owner withdrew consent, or the project is gone) means the run does nothing. */
  mayRun?(projectId: string): Promise<boolean>;
};
/** `wfRunId` (H18): the Mastra run id, written on the run's spend events; left out when the run is not a workflow. */
export type MonitorInput = { projectId: string; trigger: "schedule" | "manual"; wfRunId?: string };
export type MonitorStatus = "done" | "failed" | "duplicate" | "locked" | "capped" | "refused";
export type MonitorResult = { runId?: string; status: MonitorStatus; stopReason?: string; counts: Record<string, number>; costUsd: number | null; /** A5: semantic theme matching on or off, and why. */ embeddings: EmbedStatus };

const utcDay = (d: Date): string => d.toISOString().slice(0, 10);
const bump = (c: Record<string, number>, k: string, n = 1) => { if (n > 0) c[k] = (c[k] ?? 0) + n; };
const shiftDay = (day: string, back: number): string => new Date(Date.parse(`${day}T00:00:00Z`) - back * 86_400_000).toISOString().slice(0, 10);

/** Every result says whether the run had embeddings (A5): without them only the exact-match rules (visibility, market events) can fire. */
export async function runMonitor(deps: MonitorDeps, input: MonitorInput): Promise<MonitorResult> {
  return { ...(await runOnce(deps, input)), embeddings: embedStatusOf(deps) };
}

async function runOnce(deps: MonitorDeps, input: MonitorInput): Promise<Omit<MonitorResult, "embeddings">> {
  const { projectId } = input;
  const now = deps.clock();
  const day = utcDay(now);
  const t = deps.thresholds ?? thresholdsFromEnv();
  const holder = newMonitorRunId();
  if (deps.mayRun && !(await deps.mayRun(projectId))) return { status: "refused", stopReason: "consent_required", counts: { consent_required: 1 }, costUsd: null };
  if (!(await deps.leases.acquire(projectId, WORKFLOW, holder, LEASE_MS, now))) return { status: "locked", counts: { locked: 1 }, costUsd: null };
  let pb: Awaited<ReturnType<typeof openProjectBudget>> | undefined;
  try {
    const claim = await deps.store.claimRun({ projectId, runKey: `${projectId}:${day}`, day, now });
    if (claim.kind === "duplicate") return { runId: claim.runId, status: "duplicate", counts: { duplicate: 1 }, costUsd: null };
    const runId = claim.runId;
    const counts: Record<string, number> = {};
    if (deps.spend) {
      pb = await openProjectBudget(deps.spend, { projectId, runKind: "monitor", runId, holdUsd: monitorHoldUsd(), ...(input.wfRunId ? { wfRunId: input.wfRunId } : {}) });
      if (!pb.ok) {
        await deps.store.finishRun(projectId, runId, { status: "cancelled", stopReason: pb.reason, counts: { [pb.reason]: 1 }, costUsd: null, now: deps.clock() });
        return { runId, status: "capped", stopReason: pb.reason, counts: { [pb.reason]: 1 }, costUsd: null };
      }
    }
    const budget = createBudget(MONITOR_BUDGET, deps.price, pb?.ok ? pb.budget : undefined);
    try {
      const snapshot = await work(deps, { projectId, runId, day, t, budget, counts });
      await deps.store.finishRun(projectId, runId, { status: "done", counts, costUsd: budget.costUsd(), snapshot, now: deps.clock() });
      return { runId, status: "done", counts, costUsd: budget.costUsd() };
    } catch (e) {
      const reason = logFailure("monitor.run", e) || "step_error";
      await deps.store.finishRun(projectId, runId, { status: "failed", stopReason: reason, counts, costUsd: budget.costUsd(), now: deps.clock() }).catch((x) => logFailure("monitor.finish", x));
      return { runId, status: "failed", stopReason: reason, counts, costUsd: budget.costUsd() };
    }
  } finally {
    if (pb?.ok) await pb.close().catch((e) => logFailure("monitor.close", e));
    await deps.leases.release(projectId, WORKFLOW, holder).catch((e) => logFailure("monitor.release", e));
  }
}

type Ctx = { projectId: string; runId: string; day: string; t: Thresholds; budget: Budget; counts: Record<string, number> };

async function work(deps: MonitorDeps, c: Ctx): Promise<Snapshot> {
  const { projectId, day, t, budget, counts } = c;
  // 0. Market events from cleared feeds (replay or, once a feed is cleared, live). Never fatal.
  if (deps.ingest) {
    try { for (const [k, n] of Object.entries((await deps.ingest(projectId)).counts)) bump(counts, `feed_${k}`, n); }
    catch (e) { logFailure("monitor.ingest", e); bump(counts, "feed_failed"); }
  }

  // 1. New evidence into themes. Embedding trouble never stops the run: what is not embedded waits for the next one.
  try {
    const prep = await prepareEmbeddings({ ledger: deps.ledger, embedder: deps.embedder, budget }, projectId);
    bump(counts, "embedded", prep.embedded);
    if (prep.skipped) bump(counts, `embed_skipped_${prep.reason ?? "unknown"}`);
  } catch (e) { logFailure("monitor.embed", e); bump(counts, "embed_failed"); }
  // One space per run: the embedder's, else the mode's. Vectors and themes of any other space are never compared with it.
  const space = deps.embedder?.space ?? deps.embedSpace;
  const ids = await deps.pending(projectId, EVIDENCE_PER_RUN, space);
  if (ids.length === 0) bump(counts, "no_new_evidence");
  else {
    const label = deps.nameTheme ? (p: string, evidenceIds: string[]) => deps.nameTheme!({ projectId: p, evidenceIds, budget }) : undefined;
    const r = await assignToThemes({ ledger: deps.ledger, themes: deps.themes, space, label }, projectId, ids);
    bump(counts, "assigned", r.assigned); bump(counts, "themes_created", r.created); bump(counts, "themes_extended", r.extended);
    bump(counts, "no_vector", r.noVector); bump(counts, "unmatched", r.unmatched); bump(counts, "deferred", r.deferred);
  }

  // 2. Per-day counts, then the trend rules over every active theme, as of today. A theme whose day counts do not add up to its size (new members,
  // or a run that stopped halfway last time) is recounted from its members, so a resumed run never works from stale numbers.
  const themes = await deps.themes.listActive(projectId);
  const obsByTheme = await deps.obs.listAll(projectId);
  for (const th of themes) {
    const have = (obsByTheme.get(th.id) ?? []).reduce((n, o) => n + o.items, 0);
    if (have !== th.size) { obsByTheme.set(th.id, await rebuildObservations({ themes: deps.themes, obs: deps.obs }, projectId, th.id)); bump(counts, "themes_recounted"); }
  }
  const snapshot: Snapshot = { themes: {}, vis: { dropping: false, entered: [] } };
  const verdicts = new Map<string, ReturnType<typeof evaluateTheme>>();
  for (const th of themes) {
    const v = evaluateTheme(obsByTheme.get(th.id) ?? [], day, t);
    verdicts.set(th.id, v);
    snapshot.themes[th.id] = { recurring: v.recurring, growing: v.growing, items14: v.numbers.items14, days: v.numbers.days, sources: v.numbers.sources, items7: v.numbers.items7, prev7: v.numbers.prev7 };
    for (const f of v.flags) bump(counts, f);
  }

  // 3. Visibility and competitors.
  const cells = await deps.vis.readRollups(projectId, shiftDay(day, 20));
  const visCands = evaluateVisibility(cells, await deps.vis.listEntities(projectId), day, t);
  snapshot.vis = { dropping: visCands.some((x) => x.rule === "visibility_drop"), entered: visCands.filter((x) => x.rule === "competitor_entered").map((x) => x.subjectId).sort() };

  // 4. Only what changed since the last run becomes an alert. The first run records a baseline and raises none.
  const prev = await deps.store.lastSnapshot(projectId, day);
  const events = deps.events ? await deps.events(projectId, day) : [];
  if (!prev) { bump(counts, "baseline_run"); return snapshot; }
  const cands: Candidate[] = [];
  for (const th of themes) {
    const now = snapshot.themes[th.id]!, was = prev.themes[th.id];
    const num = (x?: typeof now): NumberMap => ({ items14: x?.items14 ?? 0, days: x?.days ?? 0, sources: x?.sources ?? 0, items7: x?.items7 ?? 0, prev7: x?.prev7 ?? 0 });
    for (const [rule, on, wasOn] of [["theme_recurring", now.recurring, was?.recurring], ["theme_growing", now.growing, was?.growing]] as const) {
      if (!on || wasOn) continue;
      const members = (await deps.themes.getMembers(projectId, th.id)).filter((m) => daysBetween(m.day, day) < t.recurringWindowDays);
      cands.push({ rule, subjectKind: "theme", subjectId: th.id, before: num(was), after: num(now), evidenceIds: members.map((m) => m.evidenceId).slice(-MAX_ALERT_EVIDENCE) });
    }
  }
  for (const v of visCands) {
    if (v.rule === "visibility_drop" && !prev.vis.dropping) cands.push({ rule: v.rule, subjectKind: "entity", subjectId: v.subjectId, before: { ...v.before }, after: { ...v.after }, evidenceIds: [] });
    if (v.rule === "competitor_entered" && !prev.vis.entered.includes(v.subjectId)) cands.push({ rule: v.rule, subjectKind: "entity", subjectId: v.subjectId, before: { ...v.before }, after: { ...v.after }, evidenceIds: [] });
  }
  cands.push(...events);
  await raise(deps, c, cands);
  return snapshot;
}

async function raise(deps: MonitorDeps, c: Ctx, cands: Candidate[]): Promise<void> {
  const { projectId, runId, day, t, counts } = c;
  let routed = 0;
  const ordered = [...cands].sort((a, b) => PRIORITY.indexOf(a.rule) - PRIORITY.indexOf(b.rule) || (a.subjectId < b.subjectId ? -1 : 1));
  for (const cand of ordered) {
    const last = await deps.store.lastAlertDay(projectId, cand.rule, cand.subjectId);
    if (cand.once && last) continue;
    let status: AlertRow["status"] = "counted";
    let reason: string | undefined;
    if (last && daysBetween(last, day) < t.cooldownDays) { status = "suppressed"; reason = "cooldown"; }
    else if (INBOX_RULES.includes(cand.rule)) {
      if (routed < t.maxInboxPerRun) { status = "routed"; routed++; } else reason = "alert_cap";
    }
    const { id, created } = await deps.store.insertAlert({ projectId, runId, rule: cand.rule, subjectKind: cand.subjectKind, subjectId: cand.subjectId, day, before: cand.before, after: cand.after, evidenceIds: cand.evidenceIds, status, reason, now: deps.clock() });
    if (!created) continue; // a resumed run: this alert was raised before
    bump(counts, `alert_${status}`);
    if (reason) bump(counts, reason);
    if (status === "routed" && deps.route) {
      try {
        const row = await deps.store.getAlert(projectId, id);
        if (row) await deps.route(row);
      } catch (e) { logFailure("monitor.route", e); bump(counts, "route_failed"); }
    }
  }
}
