import type { Mastra } from "@mastra/core/mastra";
import { createStep, createWorkflow } from "@mastra/core/workflows";
import { z } from "zod";
import { logFailure } from "../brief/log";
import { runRecordOptions, type RunRecordDeps } from "../harness/run-record";
import { sha256 } from "../listener/post";
import { runBingPull, type BingRunDeps } from "./bing/run";
import { runGscPull, type GscRunDeps } from "./gsc/run";
import type { RefreshFn } from "./prompt-refresh";
import { runCrawlForProject, type CrawlTriggerDeps } from "./trigger";

/**
 * SEO crawl, Search Console pull and Bing pull: one-step workflows plus one persisted Mastra schedule per project each.
 * Output is a status and counts only (Mastra traces store step input and output): no URL, query text, error text or key path.
 * Off by default: the wiring creates these schedules only when SEO_SCHEDULES_ENABLED is 1 or true.
 */
export const SEO_CRAWL_WORKFLOW = "seoCrawlRun";
export const GSC_PULL_WORKFLOW = "gscPullRun";
export const BING_PULL_WORKFLOW = "bingPullRun";
/** Clear of the Listener (06:00), visibility (07:00), page watch (08:00) and monitor (09:00) slots. */
export const SEO_CRAWL_CRON = "0 4 * * 1";
export const GSC_PULL_CRON = "0 5 * * *";
export const BING_PULL_CRON = "30 5 * * *";

export const seoSchedulesEnabled = (env: Record<string, string | undefined>): boolean => ["1", "true"].includes((env.SEO_SCHEDULES_ENABLED ?? "").trim().toLowerCase());

const Input = z.object({ projectId: z.string().min(1).max(200) });
const num = z.number();
const CrawlOut = z.object({ status: z.string(), runId: z.string().optional(), pages: num.optional(), capped: z.boolean().optional(), blockedByRobots: num.optional(), counts: z.record(z.string(), num).optional() });
const RefreshOut = z.object({ match: z.string(), pullId: z.string().optional(), matched: num.optional(), unmatched: num.optional(), candidates: z.string(), created: num.optional(), skipped: z.record(z.string(), num).optional() });
const GscOut = z.object({ status: z.string(), id: z.string().optional(), queries: num.optional(), pages: num.optional(), sitemaps: num.optional(), inspections: num.optional(), inspectionErrors: num.optional(), refresh: RefreshOut.optional() });

export function createSeoCrawlWorkflow(deps: CrawlTriggerDeps, rec?: RunRecordDeps) {
  const run = createStep({
    id: "run", inputSchema: Input, outputSchema: CrawlOut,
    execute: async ({ inputData }) => {
      const r = await runCrawlForProject(deps, inputData.projectId);
      return r.status === "ok" ? { status: r.status, runId: r.runId, pages: r.pages, capped: r.capped, blockedByRobots: r.blockedByRobots, counts: r.counts } : { status: r.status };
    },
  });
  return createWorkflow({ id: SEO_CRAWL_WORKFLOW, inputSchema: Input, outputSchema: CrawlOut, options: runRecordOptions(rec, { runKind: "seo_crawl", trigger: "schedule" }) }).then(run).commit();
}

/** `refresh`, when given, runs after an `ok` pull only (A6 match, then A13 candidates if enabled). It adds counts to the output and never changes the pull result. */
export function createGscPullWorkflow(deps: GscRunDeps, refresh?: RefreshFn, rec?: RunRecordDeps) {
  const run = createStep({
    id: "run", inputSchema: Input, outputSchema: GscOut,
    execute: async ({ inputData }) => {
      const r = await runGscPull(deps, { projectId: inputData.projectId });
      if (r.status !== "ok") return { status: r.status };
      const pulled = { status: r.status, id: r.id, queries: r.queries, pages: r.pages, sitemaps: r.sitemaps, inspections: r.inspections, inspectionErrors: r.inspectionErrors };
      if (!refresh) return pulled;
      try { return { ...pulled, refresh: await refresh({ projectId: inputData.projectId }) }; } catch (e) { logFailure("seo.gsc.refresh", e); return pulled; }
    },
  });
  return createWorkflow({ id: GSC_PULL_WORKFLOW, inputSchema: Input, outputSchema: GscOut, options: runRecordOptions(rec, { runKind: "gsc_pull", trigger: "schedule" }) }).then(run).commit();
}
const BingOut = z.object({ status: z.string(), id: z.string().optional(), queries: num.optional(), pages: num.optional(), sitemaps: num.optional() });

/** Daily Bing pull for one project. Output is a status and counts only; with no BING_WEBMASTER_KEY it is "not_configured" and nothing else runs. */
export function createBingPullWorkflow(deps: BingRunDeps, rec?: RunRecordDeps) {
  const run = createStep({
    id: "run", inputSchema: Input, outputSchema: BingOut,
    execute: async ({ inputData }) => {
      const r = await runBingPull(deps, { projectId: inputData.projectId });
      return r.status === "ok" ? { status: r.status, id: r.id, queries: r.queries, pages: r.pages, sitemaps: r.sitemaps } : { status: r.status };
    },
  });
  return createWorkflow({ id: BING_PULL_WORKFLOW, inputSchema: Input, outputSchema: BingOut, options: runRecordOptions(rec, { runKind: "bing_pull", trigger: "schedule" }) }).then(run).commit();
}
export type SeoWorkflows = { seoCrawlRun: ReturnType<typeof createSeoCrawlWorkflow>; gscPullRun: ReturnType<typeof createGscPullWorkflow>; bingPullRun: ReturnType<typeof createBingPullWorkflow> };

const slug = (projectId: string) => projectId.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 60);
export const seoCrawlScheduleIdFor = (projectId: string): string => `seocrawl-${slug(projectId)}-${sha256(projectId).slice(0, 8)}`;
export const gscPullScheduleIdFor = (projectId: string): string => `gscpull-${slug(projectId)}-${sha256(projectId).slice(0, 8)}`;

export const bingPullScheduleIdFor = (projectId: string): string => `bingpull-${slug(projectId)}-${sha256(projectId).slice(0, 8)}`;

async function ensure(mastra: Mastra, id: string, workflowId: string, cron: string, projectId: string, timezone: string): Promise<{ id: string; created: boolean }> {
  if (await mastra.schedules.get(`schedule_${id}`)) return { id, created: false };
  try {
    await mastra.schedules.create({ id, workflowId, cron, timezone, inputData: { projectId } });
  } catch (e) {
    if (/already exists/i.test(e instanceof Error ? e.message : "")) return { id, created: false };
    throw e;
  }
  return { id, created: true };
}

/** One persisted schedule per project, created once; an "already exists" race counts as success. */
export const ensureSeoCrawlSchedule = (mastra: Mastra, projectId: string, opts: { timezone?: string } = {}) => ensure(mastra, seoCrawlScheduleIdFor(projectId), SEO_CRAWL_WORKFLOW, SEO_CRAWL_CRON, projectId, opts.timezone ?? "UTC");
export const ensureGscPullSchedule = (mastra: Mastra, projectId: string, opts: { timezone?: string } = {}) => ensure(mastra, gscPullScheduleIdFor(projectId), GSC_PULL_WORKFLOW, GSC_PULL_CRON, projectId, opts.timezone ?? "UTC");
export const ensureBingPullSchedule = (mastra: Mastra, projectId: string, opts: { timezone?: string } = {}) => ensure(mastra, bingPullScheduleIdFor(projectId), BING_PULL_WORKFLOW, BING_PULL_CRON, projectId, opts.timezone ?? "UTC");
