import { z } from "zod";
import { logFailure } from "../brief/log";
import type { CrawlTriggerResult } from "../seo/trigger";
import type { GscRunResult } from "../seo/gsc/run";

/**
 * A3: the project's first run, started once when the founder finalizes onboarding. Three code-only steps, each on its own so one failure
 * never stops the others: seed visibility entities and prompts from the Brief (no suggester, so no model call), crawl the founder's own
 * site, and pull Search Console when a property is set. No step calls a model, so the run spends nothing under any MODEL_PROVIDER_MODE
 * and never touches the free-mode request caps. A row in app.first_runs is claimed before anything runs, so a reload or a double
 * confirm cannot start a second run. Results hold fixed codes only, never error messages, URLs or Brief text.
 */
export const FIRST_RUN_STEPS = ["seed", "crawl", "gsc"] as const;
export type FirstRunStep = (typeof FIRST_RUN_STEPS)[number];
export const StepStateSchema = z.object({ state: z.enum(["done", "skipped", "failed"]), code: z.string().max(40).optional() }).strict();
export type StepState = z.infer<typeof StepStateSchema>;
export type FirstRunSteps = Partial<Record<FirstRunStep, StepState>>;
export const StepsSchema = z.object({ seed: StepStateSchema.optional(), crawl: StepStateSchema.optional(), gsc: StepStateSchema.optional() }).strict();

export type FirstRunRow = { projectId: string; status: "running" | "done" | "failed"; steps: FirstRunSteps; startedAt: Date; finishedAt?: Date };
export type FirstRunView = { status: "not_started" | "running" | "done" | "failed"; steps?: FirstRunSteps; code?: "stale"; startedAt?: string; finishedAt?: string };

export interface FirstRunStore {
  /** Inserts the running row. Returns false when the project already has one (any status): the caller then starts nothing. */
  claim(projectId: string, now: Date): Promise<boolean>;
  finish(projectId: string, status: "done" | "failed", steps: FirstRunSteps, now: Date): Promise<void>;
  get(projectId: string): Promise<FirstRunRow | undefined>;
}

export type FirstRunDeps = {
  store: FirstRunStore;
  /** The owner accepted the current terms. Checked before the claim: a project without consent gets no row. */
  allowed(projectId: string): Promise<boolean>;
  /** Seeds from the latest Brief without a suggester. "no_brief" when there is none. */
  seed(projectId: string): Promise<"done" | "no_brief">;
  crawl(projectId: string): Promise<CrawlTriggerResult>;
  /** The stored Search Console property; undefined means not connected, and Google is not called. */
  gscProperty(projectId: string): Promise<string | undefined>;
  pullGsc(projectId: string): Promise<GscRunResult>;
  clock?: () => Date;
  /** A row still running after this long reads as failed ("stale"): the process died mid-run. Default 30 minutes. */
  staleAfterMs?: number;
};

export type KickResult = { status: "started"; done: Promise<void> } | { status: "already" } | { status: "not_allowed" };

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
  const staleMs = deps.staleAfterMs ?? 30 * 60_000;
  const step = async (name: FirstRunStep, fn: () => Promise<StepState>): Promise<StepState> => {
    try { return await fn(); } catch (e) { logFailure(`firstRun.${name}`, e); return { state: "failed", code: "error" }; }
  };

  async function run(projectId: string): Promise<void> {
    const [seed, crawl, gsc] = await Promise.all([
      step("seed", async () => ((await deps.seed(projectId)) === "no_brief" ? { state: "skipped", code: "no_brief" } : { state: "done" })),
      step("crawl", async () => crawlStep(await deps.crawl(projectId))),
      step("gsc", async () => ((await deps.gscProperty(projectId)) ? gscStep(await deps.pullGsc(projectId)) : { state: "skipped", code: "not_connected" })),
    ]);
    const steps: FirstRunSteps = { seed, crawl, gsc };
    const failed = Object.values(steps).some((s) => s.state === "failed");
    try { await deps.store.finish(projectId, failed ? "failed" : "done", steps, now()); } catch (e) { logFailure("firstRun.finish", e); }
  }

  return {
    /** Claims the run and starts it in the background. Resolves once the claim is made; `done` settles when every step has, and never rejects. */
    async kick(projectId: string): Promise<KickResult> {
      if (!(await deps.allowed(projectId))) return { status: "not_allowed" };
      if (!(await deps.store.claim(projectId, now()))) return { status: "already" };
      const done = run(projectId).catch((e) => { logFailure("firstRun.run", e); });
      return { status: "started", done };
    },
    async status(projectId: string): Promise<FirstRunView> {
      const row = await deps.store.get(projectId);
      if (!row) return { status: "not_started" };
      const view: FirstRunView = { status: row.status, steps: row.steps, startedAt: row.startedAt.toISOString(), ...(row.finishedAt ? { finishedAt: row.finishedAt.toISOString() } : {}) };
      if (row.status === "running" && now().getTime() - row.startedAt.getTime() > staleMs) return { ...view, status: "failed", code: "stale" };
      return view;
    },
  };
}
export type FirstRun = ReturnType<typeof createFirstRun>;

export function memoryFirstRunStore(): FirstRunStore {
  const rows = new Map<string, FirstRunRow>();
  return {
    async claim(projectId, at) {
      if (rows.has(projectId)) return false;
      rows.set(projectId, { projectId, status: "running", steps: {}, startedAt: at });
      return true;
    },
    async finish(projectId, status, steps, at) {
      const r = rows.get(projectId);
      if (r && r.status === "running") rows.set(projectId, { ...r, status, steps, finishedAt: at });
    },
    async get(projectId) { const r = rows.get(projectId); return r ? { ...r, steps: { ...r.steps } } : undefined; },
  };
}

type Queryable = { query: (text: string, params?: unknown[]) => Promise<{ rows: any[] }> };

export function pgFirstRunStore(pool: Queryable): FirstRunStore {
  return {
    async claim(projectId, at) {
      const r = await pool.query("INSERT INTO app.first_runs (project_id, status, steps, started_at) VALUES ($1, 'running', '{}'::jsonb, $2) ON CONFLICT (project_id) DO NOTHING RETURNING project_id", [projectId, at]);
      return r.rows.length === 1;
    },
    async finish(projectId, status, steps, at) {
      await pool.query("UPDATE app.first_runs SET status = $2, steps = $3::jsonb, finished_at = $4 WHERE project_id = $1 AND status = 'running'", [projectId, status, JSON.stringify(StepsSchema.parse(steps)), at]);
    },
    async get(projectId) {
      const r = await pool.query("SELECT project_id, status, steps, started_at, finished_at FROM app.first_runs WHERE project_id = $1", [projectId]);
      const row = r.rows[0];
      if (!row) return undefined;
      const steps = StepsSchema.safeParse(row.steps);
      return { projectId: row.project_id, status: row.status, steps: steps.success ? steps.data : {}, startedAt: new Date(row.started_at), ...(row.finished_at ? { finishedAt: new Date(row.finished_at) } : {}) };
    },
  };
}
