import { z } from "zod";
import { logFailure } from "../brief/log";
import { CLASS_PACKS, PACK_REF_RE } from "../registry/classes";
import { RunClassError, type ClassReader, type RunClass, type RunClassErrorCode, type RunClassResolver } from "../registry/classes/run-class";
import type { BusinessClass, ClassPack, WorkflowId } from "../registry/classes/schema";
import type { RegistryRunType } from "../registry/schema";
import type { CrawlTriggerResult } from "../seo/trigger";
import type { GscRunResult } from "../seo/gsc/run";

/**
 * A3: the project's first run, started once when the founder finalizes onboarding. Three code-only steps, each on its own so one failure
 * never stops the others: seed visibility entities and prompts from the Brief (no suggester, so no model call), crawl the founder's own
 * site, and pull Search Console when a property is set. No step calls a model, so the run spends nothing under any MODEL_PROVIDER_MODE
 * and never touches the free-mode request caps. A row in app.first_runs is claimed before anything runs, so a reload or a double
 * confirm cannot start a second run. Results hold fixed codes only, never error messages, URLs or Brief text.
 * A3 x C4: the run uses the class pack the founder confirmed in onboarding. The class is resolved once, before the claim, through the
 * same resolver every run path uses (classForRun); a class that cannot be read claims nothing, so no first run ever falls back to a
 * default pack. A step the pack leaves out is skipped as `not_in_pack` and its dependency is never called. The row keeps the pack ref.
 * The status view returns that ref. A finalized project with no stored class and no run row reads as not_started with code `no_class`,
 * so the page can say why. It is derived from stored state on each read, never kept in memory, so it survives a restart. A finalized
 * project with a stored class and no run row reads `class_set`: the class was saved but the kick claimed nothing (no project row, a
 * database error), so polling cannot change the answer and the panel offers a retry through the confirm route.
 * Re-run: a row that ended failed, or one still running after FIRST_RUN_STALE_MS (the process died mid-run; it reads failed/stale), can be
 * claimed again, but only by a retry kick (the panel's {retry: true}); finalize, a class pick and an approved class change keep answering
 * "already". The take-over is one conditional statement in the store, so two retries at once start one run, and a finish carries the
 * claim's start time, so a stale run that wakes up late never overwrites the run that took over. Every failed view is retryable.
 */
/** A run still `running` after this long has died mid-way: the status reads failed ("stale") and a retry may claim it again. */
export const FIRST_RUN_STALE_MS = 30 * 60_000;
export const FIRST_RUN_STEPS = ["seed", "crawl", "gsc"] as const;
export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number];
export const StepStateSchema = z.object({ state: z.enum(["done", "skipped", "failed"]), code: z.string().max(40).optional() }).strict();
export type StepState = z.infer<typeof StepStateSchema>;
export type FirstRunSteps = Partial<Record<FirstRunStep, StepState>>;
/** The pack workflow each step belongs to: a pack without it skips the step. */
export const FIRST_RUN_WORKFLOWS: Record<FirstRunStep, WorkflowId> = { seed: "visibilityRun", crawl: "seoCrawlRun", gsc: "gscPullRun" };
/** The registry entry a step calls, when it calls one: the pack's allow list must hold it too. */
export const FIRST_RUN_ENTRIES: Partial<Record<FirstRunStep, string>> = { gsc: "gsc" };
export const StepsSchema = z.object({ seed: StepStateSchema.optional(), crawl: StepStateSchema.optional(), gsc: StepStateSchema.optional() }).strict();

export type FirstRunRow = { projectId: string; status: "running" | "done" | "failed"; steps: FirstRunSteps; startedAt: Date; finishedAt?: Date; packRef?: string };
/**
 * What GET /projects/first-run returns, checked by the route before it leaves. `packRef` is the pack the run started under (0045); rows
 * from before it have none. `code`: "stale" for a run that died mid-way, "no_class" for a finalized project with no stored class and no
 * run row (a kick found no class and claimed nothing, or never ran), "class_set" for a finalized project with a stored class and no run
 * row (the class was saved but the run did not start), "consent_required" for a finalized project with no run row whose owner has not
 * accepted the current terms (it comes before no_class and class_set, since neither a pick nor a retry can start a run without it).
 */
export const FirstRunViewSchema = z.object({
  status: z.enum(["not_started", "running", "done", "failed"]),
  steps: StepsSchema.optional(),
  code: z.enum(["stale", "no_class", "class_set", "consent_required"]).optional(),
  startedAt: z.string().max(40).optional(),
  finishedAt: z.string().max(40).optional(),
  packRef: z.string().regex(PACK_REF_RE).optional(),
}).strict();
export type FirstRunView = z.infer<typeof FirstRunViewSchema>;

export interface FirstRunStore {
  /**
   * Inserts the running row. Returns false when the project already has one: the caller then starts nothing. With `staleBefore` (a retry),
   * a failed row, or a running row started before it, is taken over instead, atomically: steps cleared, the new start time and pack ref.
   */
  claim(projectId: string, now: Date, packRef?: string, staleBefore?: Date): Promise<boolean>;
  /** Writes the result only while the row is still the running row this run claimed (`startedAt` is the claim's start time). */
  finish(projectId: string, status: "done" | "failed", steps: FirstRunSteps, now: Date, startedAt: Date): Promise<void>;
  get(projectId: string): Promise<FirstRunRow | undefined>;
}

export type FirstRunDeps = {
  store: FirstRunStore;
  /** The owner accepted the current terms (access.ts ownerConsented). Checked before the claim: a project without consent gets no row. The status read uses it too (consent_required); a throw there makes the GET answer 503. */
  allowed(projectId: string): Promise<boolean>;
  /** The run-class resolver every run path uses (registry/classes/run-class.ts). Read after consent and before the claim. */
  classes: RunClassResolver;
  /** The class as stored (ProjectStore.businessClass): the status read uses it for no_class, never the resolver, which may backfill. */
  projects: ClassReader;
  /** True once the project's onboarding is finalized. Before that the Guide asks for the class, so the status never reads no_class. */
  onboardingFinalized(projectId: string): Promise<boolean>;
  /** The packs the resolver reads; the step plan comes from the same pack. Default: the packs in code. */
  packs?: Record<BusinessClass, ClassPack>;
  /** The run type the class allow list is read for. Default "dev": the first run is off in production. */
  runType?: RegistryRunType;
  /** Seeds from the latest Brief without a suggester. "no_brief" when there is none. */
  seed(projectId: string): Promise<"done" | "no_brief">;
  crawl(projectId: string): Promise<CrawlTriggerResult>;
  /** The stored Search Console property; undefined means not connected, and Google is not called. */
  gscProperty(projectId: string): Promise<string | undefined>;
  pullGsc(projectId: string): Promise<GscRunResult>;
  clock?: () => Date;
  /** A row still running after this long reads as failed ("stale") and a retry may claim it. Default FIRST_RUN_STALE_MS. */
  staleAfterMs?: number;
};

export type KickResult = { status: "started"; done: Promise<void> } | { status: "already" } | { status: "not_allowed" }
  | { status: "no_class"; code: RunClassErrorCode | "error" };

/** True when the class pack keeps this step: its workflow is in the plan and, for a step that calls one, its registry entry is allowed. */
export function stepInPack(step: FirstRunStep, rc: RunClass, packs: Record<BusinessClass, ClassPack> = CLASS_PACKS): boolean {
  const entry = FIRST_RUN_ENTRIES[step];
  return packs[rc.cls].plan.workflows.includes(FIRST_RUN_WORKFLOWS[step]) && (entry === undefined || rc.allowed.has(entry));
}
const NOT_IN_PACK: StepState = { state: "skipped", code: "not_in_pack" };

const crawlStep = (r: CrawlTriggerResult): StepState => {
  switch (r.status) {
    case "ok": return { state: "done" };
    case "no_site": return { state: "skipped", code: "no_site" };
    case "busy": return { state: "skipped", code: "busy" };
    default: return { state: "failed", code: "crawl_error" };
  }
};
const gscStep = (r: GscRunResult): StepState => {
  switch (r.status) {
    case "ok": return { state: "done" };
    case "not_configured": return { state: "skipped", code: "not_configured" };
    case "skipped": return { state: "skipped", code: "already_pulled" };
    case "busy": return { state: "skipped", code: "busy" };
    case "property_not_accessible": return { state: "failed", code: "property_not_accessible" };
    default: return { state: "failed", code: "gsc_error" };
  }
};

export function createFirstRun(deps: FirstRunDeps) {
  const now = () => (deps.clock ?? (() => new Date()))();
  const staleMs = deps.staleAfterMs ?? FIRST_RUN_STALE_MS;
  const step = async (name: FirstRunStep, fn: () => Promise<StepState>): Promise<StepState> => {
    try { return await fn(); } catch (e) { logFailure(`firstRun.${name}`, e); return { state: "failed", code: "error" }; }
  };

  async function run(projectId: string, rc: RunClass, startedAt: Date): Promise<void> {
    const packs = deps.packs ?? CLASS_PACKS;
    const inPack = (name: FirstRunStep, fn: () => Promise<StepState>) => (stepInPack(name, rc, packs) ? step(name, fn) : Promise.resolve(NOT_IN_PACK));
    const [seed, crawl, gsc] = await Promise.all([
      inPack("seed", async () => ((await deps.seed(projectId)) === "no_brief" ? { state: "skipped", code: "no_brief" } : { state: "done" })),
      inPack("crawl", async () => crawlStep(await deps.crawl(projectId))),
      inPack("gsc", async () => ((await deps.gscProperty(projectId)) ? gscStep(await deps.pullGsc(projectId)) : { state: "skipped", code: "not_connected" })),
    ]);
    const steps: FirstRunSteps = { seed, crawl, gsc };
    const failed = Object.values(steps).some((s) => s.state === "failed");
    try { await deps.store.finish(projectId, failed ? "failed" : "done", steps, now(), startedAt); } catch (e) { logFailure("firstRun.finish", e); }
  }

  return {
    /**
     * Claims the run and starts it in the background. Resolves once the claim is made; `done` settles when every step has, and never rejects.
     * `retry`: a failed or stale row is claimed again (the panel's retry only); without it any row answers "already".
     */
    async kick(projectId: string, opts: { retry?: boolean } = {}): Promise<KickResult> {
      if (!(await deps.allowed(projectId))) return { status: "not_allowed" };
      let rc: RunClass;
      try { rc = await deps.classes(projectId, deps.runType ?? "dev"); } catch (e) {
        logFailure("firstRun.class", e);
        return { status: "no_class", code: e instanceof RunClassError ? e.code : "error" };
      }
      const at = now();
      if (!(await deps.store.claim(projectId, at, rc.packRef, opts.retry ? new Date(at.getTime() - staleMs) : undefined))) return { status: "already" };
      const done = run(projectId, rc, at).catch((e) => { logFailure("firstRun.run", e); });
      return { status: "started", done };
    },
    async status(projectId: string): Promise<FirstRunView> {
      const row = await deps.store.get(projectId);
      // A read only: it never resolves the class, since the resolver may backfill one (a write). No row and a finalized onboarding mean
      // the kick claimed nothing, however long ago it was and in which process: with no stored class the founder must confirm one
      // (no_class); with one the class was saved but the run did not start (class_set), and only a retry can start it.
      if (!row) {
        if (!(await deps.onboardingFinalized(projectId))) return { status: "not_started" };
        // No consent for the current terms: no confirm or retry can start a run, so the founder is sent to the terms first.
        if (!(await deps.allowed(projectId))) return { status: "not_started", code: "consent_required" };
        return { status: "not_started", code: (await deps.projects.businessClass(projectId)) === null ? "no_class" : "class_set" };
      }
      const view: FirstRunView = { status: row.status, steps: row.steps, startedAt: row.startedAt.toISOString(), ...(row.finishedAt ? { finishedAt: row.finishedAt.toISOString() } : {}),
        ...(row.packRef && PACK_REF_RE.test(row.packRef) ? { packRef: row.packRef } : {}) };
      if (row.status === "running" && now().getTime() - row.startedAt.getTime() > staleMs) return { ...view, status: "failed", code: "stale" };
      return view;
    },
  };
}
export type FirstRun = ReturnType<typeof createFirstRun>;

export function memoryFirstRunStore(): FirstRunStore {
  const rows = new Map<string, FirstRunRow>();
  return {
    async claim(projectId, at, packRef, staleBefore) {
      // The 0045 CHECK refuses a malformed pack ref in Postgres; the fake refuses it the same way.
      if (packRef !== undefined && !PACK_REF_RE.test(packRef)) throw new Error("first run: malformed pack ref");
      const cur = rows.get(projectId);
      if (cur && !(staleBefore && (cur.status === "failed" || (cur.status === "running" && cur.startedAt < staleBefore)))) return false;
      rows.set(projectId, { projectId, status: "running", steps: {}, startedAt: at, ...(packRef ? { packRef } : {}) });
      return true;
    },
    async finish(projectId, status, steps, at, startedAt) {
      const r = rows.get(projectId);
      const parsed = StepsSchema.parse(steps); // as the pg store parses before it writes
      if (r && r.status === "running" && r.startedAt.getTime() === startedAt.getTime()) rows.set(projectId, { ...r, status, steps: parsed, finishedAt: at });
    },
    async get(projectId) { const r = rows.get(projectId); return r ? { ...r, steps: { ...r.steps } } : undefined; },
  };
}

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export function pgFirstRunStore(pool: Queryable): FirstRunStore {
  return {
    async claim(projectId, at, packRef, staleBefore) {
      // One statement: the conflict update locks the row, so a second claim waits and then finds a fresh running row and takes nothing.
      // Without staleBefore ($4 null) the WHERE is false and an existing row is never touched.
      const r = await pool.query(
        "INSERT INTO app.first_runs (project_id, status, steps, started_at, pack_ref) VALUES ($1, 'running', '{}'::jsonb, $2, $3) "
        + "ON CONFLICT (project_id) DO UPDATE SET status = 'running', steps = '{}'::jsonb, started_at = EXCLUDED.started_at, finished_at = NULL, pack_ref = EXCLUDED.pack_ref "
        + "WHERE $4::timestamptz IS NOT NULL AND (app.first_runs.status = 'failed' OR (app.first_runs.status = 'running' AND app.first_runs.started_at < $4::timestamptz)) "
        + "RETURNING project_id",
        [projectId, at, packRef ?? null, staleBefore ?? null],
      );
      return r.rows.length === 1;
    },
    async finish(projectId, status, steps, at, startedAt) {
      await pool.query("UPDATE app.first_runs SET status = $2, steps = $3::jsonb, finished_at = $4 WHERE project_id = $1 AND status = 'running' AND started_at = $5", [projectId, status, JSON.stringify(StepsSchema.parse(steps)), at, startedAt]);
    },
    async get(projectId) {
      const r = await pool.query("SELECT project_id, status, steps, started_at, finished_at, pack_ref FROM app.first_runs WHERE project_id = $1", [projectId]);
      const row = r.rows[0];
      if (!row) return undefined;
      const steps = StepsSchema.safeParse(row.steps);
      return { projectId: row.project_id, status: row.status, steps: steps.success ? steps.data : {}, startedAt: new Date(row.started_at), ...(row.finished_at ? { finishedAt: new Date(row.finished_at) } : {}), ...(row.pack_ref ? { packRef: row.pack_ref } : {}) };
    },
  };
}
