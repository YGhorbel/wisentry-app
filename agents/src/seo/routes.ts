import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { DEFAULT_GSC_SITE } from "./gsc/auth";
import type { SearchRow } from "./gsc/client";
import { windowDays, type GscStore, type StoredGscPull } from "./gsc/store";
import type { CrawlerStore } from "../traffic/logs/store";
import { botNote, crawlEvidence, ROBOTS_UNREACHABLE_HELP } from "./ai-access";
import { createRunnerRoutes, type RunnerDeps } from "./runner-routes";
import type { PromptResearchResult } from "./prompt-research";
import type { PullWithRefresh, RefreshFn } from "./prompt-refresh";
import { CRAWL_RUN_ID_RE, type CrawlStore, type StoredCrawl } from "./store";
import type { CrawlTriggerResult } from "./trigger";
import type { CrawlIssue, Severity } from "./types";

const Range = z.enum(["7", "28", "30", "90"]).transform(Number);
const TOP_ROWS = 25;
const EXAMPLE_PAGES = 5;

export type SeoRouteDeps = {
  gsc: GscStore; crawl: CrawlStore; internalToken: string;
  /** When set, POST /seo/gsc/pull is registered. Left out, the route does not exist. */
  pullGsc?: PullWithRefresh;
  /** When set, POST /seo/prompt-research/refresh is registered: it re-runs the A6 match (and A13 when enabled) on the stored pull, with no Google call. */
  refreshPrompts?: RefreshFn;
  /** The only property the pull route accepts (the service-account key is server-wide). Defaults to DEFAULT_GSC_SITE until a per-project mapping exists. */
  allowedSiteUrl?: string;
  /** Production: the pull route accepts only the project's own stored property and never falls back to allowedSiteUrl (403 property_not_set when none). */
  production?: boolean;
  /** The project's stored gsc_property. When set it is the only property the pull route accepts for that project; unset keeps allowedSiteUrl. */
  projectProperty?: (projectId: string) => Promise<string | undefined>;
  /** When set, POST /seo/crawl is registered. It crawls the project's own site only. */
  crawlProject?: (projectId: string) => Promise<CrawlTriggerResult>;
  /** When set, GET /seo/prompt-research is registered (read-only, no consent needed: it spends nothing and stores nothing). */
  /** A14 log counts, read for the AI access evidence. Without it the evidence is null. */
  crawlerLogs?: CrawlerStore;
  /** When set, POST /seo/gsc/match (A6) and POST /seo/prompt-candidates (A13) are registered, behind a per-project lease. */
  runners?: RunnerDeps;
  now?: () => Date;
  rankPrompts?: (input: { projectId: string; days?: number }) => Promise<PromptResearchResult>;
};

const PullBody = z.object({ siteUrl: z.string().min(1).max(300).regex(/^(sc-domain:[a-z0-9.-]+|https?:\/\/\S+)$/i), days: z.number().int().min(1).max(480).default(28) });

const round = (n: number, d: number) => Math.round(n * 10 ** d) / 10 ** d;

/** Totals from the page rows (the query rows leave out anonymised queries). Position is weighted by impressions. */
function totals(pages: SearchRow[]) {
  const clicks = pages.reduce((n, r) => n + r.clicks, 0);
  const impressions = pages.reduce((n, r) => n + r.impressions, 0);
  const position = impressions > 0 ? pages.reduce((n, r) => n + r.position * r.impressions, 0) / impressions : 0;
  return { clicks, impressions, ctr: impressions > 0 ? round(clicks / impressions, 6) : 0, position: round(position, 2) };
}

const top = (rows: SearchRow[]) => [...rows].sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions).slice(0, TOP_ROWS);

function gscView(s: StoredGscPull) {
  const p = s.pull;
  return {
    siteUrl: p.siteUrl, startDate: p.startDate, endDate: p.endDate, windowDays: windowDays(p), pulledAt: p.pulledAt,
    totals: totals(p.pages), queries: top(p.queries), pages: top(p.pages),
    sitemaps: { count: p.sitemaps.length, submitted: p.sitemaps.reduce((n, m) => n + m.submitted, 0), indexed: p.sitemaps.reduce((n, m) => n + m.indexed, 0), errors: p.sitemaps.reduce((n, m) => n + m.errors, 0), warnings: p.sitemaps.reduce((n, m) => n + m.warnings, 0) },
  };
}

const ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

function crawlView(s: StoredCrawl) {
  const c = s.crawl;
  const groups = new Map<string, { kind: CrawlIssue["kind"]; severity: Severity; count: number; pageUrls: string[] }>();
  for (const i of c.issues) {
    const key = `${i.severity}:${i.kind}`;
    const g = groups.get(key) ?? { kind: i.kind, severity: i.severity, count: 0, pageUrls: [] };
    g.count++;
    if (g.pageUrls.length < EXAMPLE_PAGES && !g.pageUrls.includes(i.pageUrl)) g.pageUrls.push(i.pageUrl);
    groups.set(key, g);
  }
  const issues = [...groups.values()].sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || b.count - a.count);
  return { origin: c.origin, finishedAt: c.finishedAt, pages: c.pages.length, capped: c.capped, counts: c.counts, issues };
}

/** GET /seo/view?range=7|28|30|90: Search Console totals and top rows, and the latest crawl's issues grouped by kind. 404 when the project has neither. */
export function createSeoRoutes(deps: SeoRouteDeps) {
  return [
    registerApiRoute("/seo/view", { method: "GET", handler: async (c) => {
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      const range = Range.safeParse(new URL(c.req.url).searchParams.get("range") ?? undefined);
      if (!range.success) return c.json({ error: "Invalid request" }, 400);
      try {
        // A pull of exactly the asked window if there is one, otherwise the newest; the reply says which window it covers.
        const pull = (await deps.gsc.latest(id.projectId, range.data)) ?? (await deps.gsc.latest(id.projectId));
        const crawl = await deps.crawl.latest(id.projectId);
        if (!pull && !crawl) return c.json({ error: "Not found" }, 404);
        return c.json({ gsc: pull ? gscView(pull) : null, crawl: crawl ? crawlView(crawl) : null });
      } catch (e) { logFailure("seo.view", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    ...(deps.pullGsc ? [pullRoute(deps.pullGsc, deps.internalToken, deps.allowedSiteUrl ?? DEFAULT_GSC_SITE, deps.projectProperty, deps.production)] : []),
    ...(deps.crawlProject ? [crawlRoute(deps.crawlProject, deps.internalToken)] : []),
    aiAccessRoute(deps),
    ...(deps.rankPrompts ? [promptResearchRoute(deps.rankPrompts, deps.internalToken)] : []),
    ...(deps.refreshPrompts ? [refreshRoute(deps.refreshPrompts, deps.internalToken)] : []),
    ...(deps.runners ? createRunnerRoutes(deps.runners, deps.internalToken) : []),
  ];
}

const EVIDENCE_DAYS = 28;
const day = (d: Date) => d.toISOString().slice(0, 10);

/** GET /seo/ai-access?run=: the project's latest crawl's AI bot table and llms.txt result, plus A14 log evidence over the last 28 days (computed on read). `run`, when given, must be that latest run. 404 when there is no crawl with the audit. */
function aiAccessRoute(deps: SeoRouteDeps) {
  return registerApiRoute("/seo/ai-access", { method: "GET", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    const run = new URL(c.req.url).searchParams.get("run");
    if (run !== null && !CRAWL_RUN_ID_RE.test(run)) return c.json({ error: "Invalid request" }, 400);
    try {
      const latest = await deps.crawl.latest(id.projectId);
      const access = latest?.crawl.aiAccess;
      if (!latest || !access || (run !== null && run !== latest.id)) return c.json({ error: "Not found" }, 404);
      let evidence = null;
      if (deps.crawlerLogs) {
        const end = (deps.now ?? (() => new Date()))();
        const rows = await deps.crawlerLogs.list(id.projectId, day(new Date(end.getTime() - (EVIDENCE_DAYS - 1) * 86_400_000)), day(end));
        evidence = crawlEvidence(rows, access.bots);
      }
      return c.json({ runId: latest.id, origin: latest.crawl.origin, finishedAt: latest.crawl.finishedAt, robots: access.robots, ...(access.robots === "error" ? { robotsHelp: ROBOTS_UNREACHABLE_HELP } : {}), bots: access.bots.map((b) => { const note = botNote(b.bot); return note ? { ...b, note } : b; }), llms: access.llms, evidence });
    } catch (e) { logFailure("seo.ai-access", e); return c.json({ error: "Unavailable" }, 503); }
  } });
}

const MAX_RESEARCH_ROWS = 200;
const ResearchQuery = z.object({ days: z.coerce.number().int().min(1).max(480).optional() });

/** GET /seo/prompt-research?days=: the caller's prompts ranked by Search Console impressions (at most 200 rows). Read-only. */
function promptResearchRoute(rank: NonNullable<SeoRouteDeps["rankPrompts"]>, internalToken: string) {
  return registerApiRoute("/seo/prompt-research", { method: "GET", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    const q = ResearchQuery.safeParse({ days: new URL(c.req.url).searchParams.get("days") ?? undefined });
    if (!q.success) return c.json({ error: "Invalid request" }, 400);
    try {
      const out = await rank({ projectId: id.projectId, days: q.data.days });
      return c.json({ ...out, ranked: out.ranked.slice(0, MAX_RESEARCH_ROWS) });
    } catch (e) { logFailure("seo.prompt-research", e); return c.json({ error: "Unavailable" }, 503); }
  } });
}

const RefreshBody = z.object({ days: z.number().int().min(1).max(480).optional() });

/** POST /seo/prompt-research/refresh {days?}: re-run the match on the caller's stored pull (never a project id from the body). No Google call and no lease: the match replaces one pull's rows, so a repeat is harmless. The reply holds counts only. */
function refreshRoute(refresh: RefreshFn, internalToken: string) {
  return registerApiRoute("/seo/prompt-research/refresh", { method: "POST", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    const raw = await c.req.json().catch(() => ({}));
    const body = RefreshBody.safeParse(raw ?? {});
    if (!body.success) return c.json({ error: "Invalid request" }, 400);
    try { return c.json(await refresh({ projectId: id.projectId, days: body.data.days })); } catch (e) { logFailure("seo.prompt-research.refresh", e); return c.json({ error: "Unavailable" }, 503); }
  } });
}

/** POST /seo/crawl: one technical crawl of the caller's own project site (the URL comes from the project's brief, never the request; the body is not read). Busy or no site is 409, a failed crawl 502. The reply holds counts only. */
function crawlRoute(run: NonNullable<SeoRouteDeps["crawlProject"]>, internalToken: string) {
  return registerApiRoute("/seo/crawl", { method: "POST", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    try {
      const out = await run(id.projectId);
      return c.json(out, out.status === "busy" || out.status === "no_site" ? 409 : out.status === "error" ? 502 : 200);
    } catch (e) { logFailure("seo.crawl", e); return c.json({ error: "Unavailable" }, 503); }
  } });
}

/** POST /seo/gsc/pull {siteUrl, days?}: one pull for the caller's own project (never a project id from the body). Only the one allowed property is accepted (403 otherwise, before any run). In production the project's own stored property is the only one (403 property_not_set when none). Not configured is 200, busy 409, a Google failure 502, a property the service account cannot see 422. */
function pullRoute(run: NonNullable<SeoRouteDeps["pullGsc"]>, internalToken: string, allowedSite: string, projectProperty?: SeoRouteDeps["projectProperty"], production = false) {
  return registerApiRoute("/seo/gsc/pull", { method: "POST", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    const body = PullBody.safeParse(await c.req.json().catch(() => null));
    if (!body.success) return c.json({ error: "Invalid request" }, 400);
    try {
      const own = await projectProperty?.(id.projectId);
      if (production && !own) return c.json({ error: "property_not_set" }, 403);
      const allowed = own ?? allowedSite;
      if (body.data.siteUrl !== allowed) return c.json({ error: "Property not allowed" }, 403);
      const out = await run({ projectId: id.projectId, siteUrl: body.data.siteUrl, days: body.data.days });
      return c.json(out, out.status === "busy" ? 409 : out.status === "error" ? 502 : out.status === "property_not_accessible" ? 422 : 200);
    } catch (e) { logFailure("seo.gsc.pull", e); return c.json({ error: "Unavailable" }, 503); }
  } });
}
