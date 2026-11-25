import { readFileSync } from "node:fs";
import { crawlCapSetting } from "../crawl-cap";
import { Memory } from "@mastra/memory";
import { createPool } from "../db";
import { readAgentsConfig } from "../config";
import { createBriefFromSiteWorkflow } from "../brief/workflow";
import { createRealBriefDeps } from "../brief/real";
import { createRealInsightDeps } from "../insights/real";
import { createInsightWorkflows } from "../insights/workflows";
import { createRealListenerDeps } from "../listener/real";
import { createListenerWorkflow } from "../listener/workflow";
import { createMentionRoutes, pgMentionReader } from "../listener/mentions";
import { createBriefService, pgBriefStore } from "../brief/service";
import { assertBedrockOnly, assertFreeChainsIndependent, assertJudgeIndependent, modelFor } from "../models";
import { loadRegistry } from "../registry";
import { createRunClassResolver, packRefFor } from "../registry/classes/run-class";
import { createOnboardingAgents, createRealOnboardingDeps, siteReader } from "../onboarding/real";
import { createOnboardingRoutes } from "../onboarding/routes";
import { createOnboardingTurnWorkflow } from "../onboarding/workflow";
import { pgOnboardingStore } from "../onboarding/store";
import { pgLeases } from "../lease";
import { createPageWatchDeps } from "../pagewatch/real";
import { createPageWatchRoutes } from "../pagewatch/routes";
import { createPageWatchWorkflow } from "../pagewatch/workflow";
import { createVisibilityRunRoute } from "../visibility/run-route";
import { buildTargets, runnableTargets, type RunType } from "../visibility/targets";
import { createVisibilityWorkflow } from "../visibility/workflow";
import { createRealVisJudge } from "../visibility/judge/real";
import { createPromptSuggesterAgent, makeSuggestPrompts } from "../visibility/prompt-suggester";
import { createVisibilityRoutes } from "../visibility/routes";
import { createClaimsRoute } from "../visibility/claims-route";
import { createGapListRoute } from "../visibility/gap-list-route";
import { pgLedgerStore } from "../ledger/store";
import { pgVisStore } from "../visibility/store-pg";
import { createRealReportRoutes } from "../report/real";
import { pgReportStore } from "../report/store";
import { startStaleReportSweeper } from "../report/sweep";
import type { Mastra } from "@mastra/core/mastra";
import { buildMastra } from "./factory";
import { installModelCallProfiler } from "../profile";
import { createStorage } from "./storage";
import { resumeWithRecord, type RunRecordDeps } from "../harness/run-record";
import { createStepTracker, runStepsPrunable, snapshotReader } from "../harness/run-steps";
import { pgRunStore } from "../harness/store-pg";
import { pgDecisionLogStore } from "../decisions/store-pg";
import { abandonAfterMsFromEnv, startAbandonSweeper } from "../harness/abandon";
import { pgProjectStore } from "../projects/store";
import { CONSENT_VERSION, ownerConsented } from "../projects/access";
import { createFirstRun, pgFirstRunStore } from "../projects/first-run";
import { createFirstRunRoutes } from "../projects/first-run-routes";
import { createFirstRunClassConfirm, withFirstRunKick } from "../projects/first-run-class";
import { seedFromBrief } from "../visibility/seed";
import { createSigninRoutes } from "../signin/routes";
import { pgSigninStore } from "../signin/store";
import { createDigestRoutes } from "../digest/routes";
import { pgDigestPrefStore } from "../digest/store";
import { classChangeHook, createClassChangeRoutes, type ClassChangeDeps } from "../projects/class-change";
import { pgInsightStore } from "../insights/store-pg";
import { createInboxRoutes } from "../inbox/routes";
import { startInboxReaper } from "../inbox/service";
import { pgInboxStore } from "../inbox/store";
import { spendCapsFromEnv } from "../spend/config";
import { deleteProjectData, exportProjectData } from "../privacy/delete";
import { createPrivacyRoutes } from "../privacy/routes";
import { startSweeper } from "../privacy/retention";
import { fetchTransport as fetchBingTransport, loadBingConfig } from "../seo/bing/auth";
import { pgBingStore } from "../seo/bing/store-pg";
import type { BingRunDeps } from "../seo/bing/run";
import { createSeoRoutes } from "../seo/routes";
import { fetchTransport, loadGscConfig } from "../seo/gsc/auth";
import { createProjectSiteService } from "../projects/site";
import { runGscPull, type GscRunDeps } from "../seo/gsc/run";
import { runGa4Pull } from "../traffic/ga4/run";
import { pgGa4Store } from "../traffic/ga4/store-pg";
import { pgCrawlerStore } from "../traffic/logs/store-pg";
import { createTrafficRoutes } from "../traffic/routes";
import { pgGscStore } from "../seo/gsc/store-pg";
import { pgCrawlStore } from "../seo/store-pg";
import { pgMatchStore } from "../seo/match-store-pg";
import { runPromptMatch } from "../seo/match-run";
import { runPromptCandidates } from "../seo/prompt-candidates";
import { rankPrompts } from "../seo/prompt-research";
import { promptCandidatesAuto, refreshPromptResearch, withRefresh, type RefreshFn } from "../seo/prompt-refresh";
import { runCrawlForProject, type CrawlTriggerDeps } from "../seo/trigger";
import { createBingPullWorkflow, createGscPullWorkflow, createSeoCrawlWorkflow, seoSchedulesEnabled } from "../seo/workflow";
import { dnsLookup, nodeTransport, USER_AGENT } from "../brief/transport";
import { createStudioRoutes } from "../studio/routes";
import { createCapabilityMissRoutes } from "../capability/routes";
import { createRouterRoutes } from "../ask-router/routes";
import { routerFromEnv } from "../ask-router/real";
import { capabilityMissesPrunable } from "../capability/prune";
import { createPgCapabilityMissStore } from "../capability/store-pg";
import { createMonitorRoutes } from "../monitor/routes";
import { createRealMonitorDeps } from "../monitor/real";
import { runMonitor } from "../monitor/run";
import { pgMonitorStore } from "../monitor/run-store";
import { pgObservationStore } from "../monitor/observations";
import { pgThemeStore } from "../monitor/store-pg";
import { createMonitorWorkflow } from "../monitor/workflow";
import { ensureProjectSchedules } from "./schedules";
import { spendDepsFrom } from "../spend/config";
import { pgSpendStore } from "../spend/store-pg";

installModelCallProfiler(); // no-op unless PROFILE_STAGES=1 outside production
const config = readAgentsConfig(process.env);
const abandonAfterMs = abandonAfterMsFromEnv(process.env); // H19: a bad RUN_ABANDON_AFTER_MINUTES stops boot here
assertBedrockOnly(); // full AWS: a non-Bedrock model setting stops the server here
assertJudgeIndependent();
assertFreeChainsIndependent(); // MR1: no-op unless MODEL_PROVIDER_MODE=free
const registryEntries = loadRegistry(); // H6: refuses write_external, code_exec, banned hosts, undated ok terms and any MCP server switched on

// Every call is time-boxed (src/db.ts); the Mastra store gets its own pool so its memory reads obey the same limits.
const pool = createPool(config.databaseUrl);
const storage = createStorage(config.databaseUrl, { pool: createPool(config.databaseUrl) });
// H2: every workflow run is recorded in app.runs; a store failure is logged and never fails the run.
// H3: its steps go to app.run_steps; a live run's steps are polled every 5 minutes, which is also its heartbeat for the abandon sweep.
const runStore = pgRunStore(pool);
// Founder chat step 3: asks the chat could not answer, counted as ids and enums per project and UTC day (app.capability_misses, 0049).
const capabilityMisses = createPgCapabilityMissStore(pool);
// C3 (ADR #179): every run path asks the project's class pack what it may use, and each run records the pack ref when it starts.
const projectStore = pgProjectStore(pool);
// C4: no run sees a null class. While onboarding is open the founder's confirm_class decides it; any other classless project is backfilled to b2c.
const onboardingStore = pgOnboardingStore(pool);
const classGate = { projects: projectStore, onboardingActive: async (p: string) => (await onboardingStore.get(p))?.status === "active" };
const onboardingFinalized = async (p: string) => (await onboardingStore.get(p))?.status === "finalized";
const classes = createRunClassResolver({ ...classGate, entries: registryEntries });
const rec: RunRecordDeps = { store: runStore, tracker: createStepTracker({ store: runStore }), packRef: (p, kind) => packRefFor(classGate, p, kind) };
// The approval inbox (P10). Every spend deps below carries it, so a run refused by a money cap opens the cap item (raise or wait, H21).
const inboxStore = pgInboxStore(pool);
// Onboarding turns and the Brief extractor and suggester are charged to the monthly record (P07); priced at the cheap tier unless a call names its model.
const smallCallSpend = spendDepsFrom(pgSpendStore(pool), process.env, modelFor("cheap"), inboxStore);
const brief = createRealBriefDeps({ pool, spend: smallCallSpend });

const onboardingAgents = createOnboardingAgents();
const onboardingDeps = {
  ...createRealOnboardingDeps({
    pool,
    memory: new Memory({ storage, options: { lastMessages: 6 } }),
    agents: onboardingAgents,
    spend: smallCallSpend,
    projects: projectStore, // C4: the Guide asks for the class and cannot finish without one
    readSite: siteReader(createBriefFromSiteWorkflow(brief, rec) as never),
  }),
  // A3: finalizing the Brief starts the project's first run (`firstRun` is defined below, after the crawl and Search Console deps). Not in production.
  onFinalized: async (projectId: string) => { await firstRun?.kick(projectId); },
};
const listenerDeps = createRealListenerDeps({ pool, classes }); // undefined unless LISTENER_REPLAY_DIR points at saved runs
const insightDeps = createRealInsightDeps({ pool, classes }); // undefined unless INSIGHTS_ENABLED=1
const studioUser = process.env.MASTRA_STUDIO_USER?.trim() || undefined;
const onboardingWorkflow = createOnboardingTurnWorkflow(onboardingDeps, rec);
// Runs ask answer engines. Development uses the free stub; VIS_RUN_TYPE=internal_test (with keys and models; H34a made OpenAI, Anthropic and Perplexity internal_test_only, Gemini blocked) is the only way to a paid call.
const visRunType: RunType = process.env.VIS_RUN_TYPE === "internal_test" ? "internal_test" : "dev";
const visTargets = buildTargets(process.env);
const visStore = pgVisStore(pool);
const visRunDeps = {
  spend: spendDepsFrom(pgSpendStore(pool), process.env, undefined, inboxStore), store: visStore, judgeRun: createRealVisJudge(visStore).judgeRun, leases: pgLeases(pool), clock: () => new Date(), runType: visRunType,
  resolveTargets: (engineIds: string[], runType: RunType) => runnableTargets(visTargets, engineIds, process.env, runType),
  classes,
};
const visibilityRoutes = createVisibilityRoutes({
  store: visStore,
  briefs: createBriefService(pgBriefStore(pool)),
  suggestPrompts: makeSuggestPrompts(createPromptSuggesterAgent(modelFor("cheap"))), // the model is called only when a founder seeds
  internalToken: config.internalToken,
});
// #177 item 2: the AI claims check reads stored answers, the Brief and brand-domain evidence. No judge is wired, so a read never spends.
visibilityRoutes.push(createClaimsRoute({ store: visStore, briefs: createBriefService(pgBriefStore(pool)), ledger: pgLedgerStore(pool), internalToken: config.internalToken }));
// #177 item 5: the owned and earned gap list reads stored answers and the Brief's site host only; no model.
visibilityRoutes.push(createGapListRoute({ store: visStore, briefs: createBriefService(pgBriefStore(pool)), internalToken: config.internalToken }));
if (process.env.DEPLOY_ENV !== "production") visibilityRoutes.push(createVisibilityRunRoute({ run: visRunDeps, internalToken: config.internalToken }));

const reportRoutes = createRealReportRoutes({ pool, internalToken: config.internalToken, rec }); // undefined unless REPORTS_ENABLED=1

// The approval inbox routes (P10): answers continue a suspended run from its stored snapshot, so a restart in between loses nothing.
// C4: the inbox is mounted also with the insight modes off, since a class change (POST /projects/class) waits for its approval there.
const classChangeDeps: ClassChangeDeps = { projects: projectStore, inbox: inboxStore, briefs: pgBriefStore(pool), onboardingActive: classGate.onboardingActive, clock: () => new Date() };
const inboxRoutes = [
  ...createInboxRoutes({
    internalToken: config.internalToken,
    svc: {
      inbox: inboxStore, insights: insightDeps?.insights ?? pgInsightStore(pool), spend: pgSpendStore(pool), caps: spendCapsFromEnv(), clock: () => new Date(),
      resumeWorkflow: (a) => resumeWithRecord(rec, { projectId: a.projectId, runId: a.runId, read: snapshotReader(mastraRef, a.workflowId, a.runId) }, async () => { const r = await mastraRef!.getWorkflow(a.workflowId as "insightExplore").createRun({ runId: a.runId }); await r.resume({ step: a.stepId, resumeData: a.resumeData as never }); }),
      // A3 x C4: an approved class change also starts the first run of a finalized project (idempotent: one claim per project).
      classChange: withFirstRunKick(classChangeHook(classChangeDeps), { kick: async (p) => firstRun?.kick(p), onboardingFinalized }),
    },
    ...(insightDeps ? { startExplore: async (projectId: string) => { const r = await (await mastraRef!.getWorkflow("insightExplore").createRun()).start({ inputData: { projectId } }); return { started: true, status: r.status }; } } : {}),
  }),
  ...createClassChangeRoutes({ deps: classChangeDeps, internalToken: config.internalToken }),
];
if (insightDeps) startInboxReaper({ inbox: inboxStore, insights: insightDeps.insights, clock: () => new Date() });
let mastraRef: Mastra | undefined;

// Monitoring and alerts (step J). Off wherever the insight modes are off; a manual run route exists outside production only.
const monitorDeps = createRealMonitorDeps({ pool, insight: insightDeps, projects: projectStore });
const monitorRoutes = monitorDeps
  ? createMonitorRoutes({
      store: pgMonitorStore(pool), themes: pgThemeStore(pool), obs: pgObservationStore(pool), internalToken: config.internalToken, clock: () => new Date(),
      ...(process.env.DEPLOY_ENV !== "production" ? { run: (projectId: string) => runMonitor(monitorDeps, { projectId, trigger: "manual" }) } : {}),
    })
  : [];

// SEO crawl and Search Console schedules: off unless SEO_SCHEDULES_ENABLED is 1 or true. Nothing fires until the agents server is deployed.
const seoSchedules = seoSchedulesEnabled(process.env);
const projectSiteService = createProjectSiteService({ store: projectStore, latestBriefUrl: async (p) => (await createBriefService(pgBriefStore(pool)).latest(p))?.sourceUrl, get config() { return loadGscConfig(process.env, (p) => readFileSync(p, "utf8")); }, transport: fetchTransport });
const seoCrawlDeps: CrawlTriggerDeps = { store: pgCrawlStore(pool), leases: pgLeases(pool), crawl: { lookup: dnsLookup, transport: nodeTransport, userAgent: USER_AGENT }, siteUrl: async (p) => (await projectStore.site(p)).siteUrl ?? (await createBriefService(pgBriefStore(pool)).latest(p))?.sourceUrl, pageCap: 50, throttleMs: 500, pageCapSetting: crawlCapSetting(visStore) }; // Q5: the project setting can only lower the 50
// The key is read per run through the getter, never at boot; with GSC_KEY_FILE unset a run answers "not_configured" and calls nothing.
const seoGscDeps: GscRunDeps = { get config() { return loadGscConfig(process.env, (p) => readFileSync(p, "utf8")); }, transport: fetchTransport, store: pgGscStore(pool), leases: pgLeases(pool), projectProperty: (p) => projectStore.site(p).then((x) => x.gscProperty) };
// After a pull (route and schedule) the A6 match runs on it; A13 candidates only when PROMPT_CANDIDATES_AUTO is 1 or true. No model, no network.
const candidatesAuto = promptCandidatesAuto(process.env);
const refreshPrompts: RefreshFn = (i) => refreshPromptResearch({ gsc: pgGscStore(pool), vis: visStore, matches: pgMatchStore(pool), candidatesAuto }, i);
// The Bing key is read per run through the getter, never at boot; with BING_WEBMASTER_KEY unset a run answers "not_configured" and calls nothing.
// A3: the first run after onboarding: seed (no suggester, so no model call), crawl and Search Console, once per project. Code only, so it
// spends nothing in any MODEL_PROVIDER_MODE. Development and compose only: production keeps its config until sign-in is deployed.
const firstRunConsented = ownerConsented(projectStore);
const firstRun = process.env.DEPLOY_ENV === "production" ? undefined : createFirstRun({
  store: pgFirstRunStore(pool),
  allowed: firstRunConsented,
  // A3 x C4: the class the founder confirmed in onboarding picks the pack; a class that cannot be read starts nothing (no default pack).
  classes,
  // The status reads no_class from stored state (finalized, no stored class, no run row), so it survives a restart.
  projects: projectStore,
  onboardingFinalized,
  runType: visRunType,
  seed: async (p) => { const b = await createBriefService(pgBriefStore(pool)).latest(p); if (!b) return "no_brief"; await seedFromBrief(visStore, b, {}); return "done"; },
  crawl: (p) => runCrawlForProject(seoCrawlDeps, p),
  gscProperty: (p) => projectStore.site(p).then((x) => x.gscProperty),
  pullGsc: (p) => runGscPull({ ...seoGscDeps, checkAccessible: true }, { projectId: p }),
});
const seoBingDeps: BingRunDeps = { get config() { return loadBingConfig(process.env); }, transport: fetchBingTransport, store: pgBingStore(pool), leases: pgLeases(pool), siteUrl: seoCrawlDeps.siteUrl };
const pageWatchDeps = createPageWatchDeps(pool);

export const mastra = buildMastra({
  brief: { deps: brief, agents: { briefExtractor: brief.agents.extractor, briefSuggester: brief.agents.suggester } },
  onboarding: {
    routes: createOnboardingRoutes(onboardingDeps, config.internalToken, onboardingWorkflow),
    workflow: onboardingWorkflow,
    // Registered agents are callable through Mastra's own REST routes, which skip the Guide's guards and caps: Studio (dev) only.
    agents: studioUser ? { onboardingUnderstand: onboardingAgents.understandPlain, onboardingRespond: onboardingAgents.respond, onboardingInfer: onboardingAgents.infer } : {},
  },
  visibility: { routes: visibilityRoutes, workflow: createVisibilityWorkflow(visRunDeps, rec) },
  reports: reportRoutes,
  listener: listenerDeps ? { workflow: createListenerWorkflow(listenerDeps, rec) } : undefined,
  insights: insightDeps
    ? {
        workflows: createInsightWorkflows(insightDeps, rec),
        // Registered agents are callable through Mastra's own REST routes without the run's request context and budget: Studio (dev) only.
        agents: studioUser ? { insightSegments: insightDeps.agents.segments, insightObjections: insightDeps.agents.objections, insightExplore: insightDeps.agents.explore, insightThemeLabeller: insightDeps.labeller, insightQuoteMiner: insightDeps.miner } : {},
      }
    : undefined,
  storage,
  model: modelFor("cheap"),
  internalToken: config.internalToken,
  studioUser,
  inbox: { routes: inboxRoutes },
  privacy: { routes: createPrivacyRoutes({ pool, internalToken: config.internalToken, remove: (p) => deleteProjectData(pool, p), exportData: (p, u) => exportProjectData(pool, p, u) }) },
  // The Search Console key is read per request, never at boot; with GSC_KEY_FILE unset the pull route answers "not_configured" and calls nothing.
  seo: { routes: createSeoRoutes({ gsc: pgGscStore(pool), crawl: pgCrawlStore(pool), internalToken: config.internalToken, crawlerLogs: pgCrawlerStore(pool), rankPrompts: (i) => rankPrompts({ ...i, gsc: pgGscStore(pool), vis: visStore, matches: pgMatchStore(pool) }), projectProperty: (p) => projectStore.site(p).then((x) => x.gscProperty), production: process.env.DEPLOY_ENV === "production", pullGsc: withRefresh((i) => runGscPull({ ...seoGscDeps, checkAccessible: true }, i), refreshPrompts), refreshPrompts, runners: { match: (i) => runPromptMatch({ ...i, gsc: pgGscStore(pool), vis: visStore, matches: pgMatchStore(pool) }), candidates: (i) => runPromptCandidates({ ...i, gsc: pgGscStore(pool), vis: visStore, matches: pgMatchStore(pool) }), leases: pgLeases(pool) }, crawlProject: (projectId) => runCrawlForProject(seoCrawlDeps, projectId) }), ...(seoSchedules ? { workflows: { seoCrawlRun: createSeoCrawlWorkflow(seoCrawlDeps, rec), gscPullRun: createGscPullWorkflow(seoGscDeps, refreshPrompts, rec), bingPullRun: createBingPullWorkflow(seoBingDeps, rec) } } : {}) },
  // The GA4 key is read per request; with GA4_KEY_FILE or GA4_PROPERTY_ID unset the pull route answers "not_configured" and calls nothing. No vendor IP ranges are loaded, so uploaded hits count as claimed.
  traffic: { routes: createTrafficRoutes({ internalToken: config.internalToken, crawler: pgCrawlerStore(pool), ranges: {}, pullGa4: (i) => runGa4Pull({ env: process.env, readFile: (p) => readFileSync(p, "utf8"), transport: fetchTransport, store: pgGa4Store(pool), leases: pgLeases(pool) }, i) }) },
  // H22: Settings > Usage reads the spend record and today's cap item; the raise itself goes through the inbox decide route.
  studio: { routes: [...createStudioRoutes({ internalToken: config.internalToken, schedules: () => mastraRef!.schedules, env: process.env, readFile: (p) => readFileSync(p, "utf8"), usage: { store: pgSpendStore(pool), inbox: inboxStore, caps: spendCapsFromEnv(), clock: () => new Date() },
    runs: { runs: runStore, spend: pgSpendStore(pool), inbox: inboxStore, caps: spendCapsFromEnv(), clock: () => new Date() }, memory: { decisions: pgDecisionLogStore(pool) } }),
    ...createCapabilityMissRoutes({ internalToken: config.internalToken, store: capabilityMisses }),
    ...(process.env.DEPLOY_ENV !== "production" ? createRouterRoutes({ internalToken: config.internalToken, route: routerFromEnv({ misses: capabilityMisses }) }) : [])] },
  monitor: monitorDeps ? { routes: monitorRoutes, workflow: createMonitorWorkflow(monitorDeps, rec) } : undefined,
  mentions: { routes: createMentionRoutes({ reader: pgMentionReader(pool), internalToken: config.internalToken }) },
  // D3: magic-link sign-in for dev and docker compose. Production keeps its config (Cognito, not deployed), so these routes are not mounted there.
  // A3 x C4: POST /projects/first-run/class lets the founder confirm the class after onboarding, and a no_class first run starts again.
  firstRun: firstRun ? { routes: createFirstRunRoutes({ firstRun, internalToken: config.internalToken, confirmClass: createFirstRunClassConfirm({ projects: projectStore, firstRun, allowed: firstRunConsented, onboardingFinalized, classChange: classChangeDeps, clock: () => new Date() }) }) } : undefined,
  signin: process.env.DEPLOY_ENV === "production" ? undefined : { routes: createSigninRoutes({ store: pgSigninStore(pool), projects: projectStore, internalToken: config.internalToken }) },
  digest: process.env.DEPLOY_ENV === "production" ? undefined : { routes: createDigestRoutes({ signin: pgSigninStore(pool), projects: projectStore, inbox: inboxStore, monitor: pgMonitorStore(pool), prefs: pgDigestPrefStore(pool), internalToken: config.internalToken }) },
  // The daily check exists only with the monitor: without it page_change events are stored but raise no alerts.
  pageWatch: { routes: createPageWatchRoutes({ deps: pageWatchDeps, internalToken: config.internalToken }), ...(monitorDeps ? { workflow: createPageWatchWorkflow(pageWatchDeps, rec) } : {}) },
  access: { store: projectStore, siteService: projectSiteService, onConsented: (projectId: string) => ensureProjectSchedules(mastraRef!, projectId, { listener: !!listenerDeps, monitor: !!monitorDeps, pageWatch: !!monitorDeps, seoCrawl: seoSchedules, gscPull: seoSchedules, bingPull: seoSchedules, visibilityCadence: visStore.getSettings(projectId).then((s) => s.cadence) }).then(() => undefined), autoCreate: process.env.DEPLOY_ENV === "development", ...(process.env.DEPLOY_ENV === "development" ? { devConsentUser: "dev-user" } : {}) },
});
startSweeper(storage); // traces older than 30 days are dropped daily, the first pass 10 minutes after boot
startSweeper(runStepsPrunable(runStore)); // H3: run_steps rows older than RUN_STEPS_RETENTION_DAYS (30), on the same daily pattern
startSweeper(capabilityMissesPrunable(capabilityMisses)); // founder chat step 3: capability_misses rows older than 90 days
// H19: runs whose process died (no progress for RUN_ABANDON_AFTER_MINUTES) become `abandoned` and free their hold; at boot, then every 5 minutes.
startAbandonSweeper({ runs: runStore, spend: pgSpendStore(pool), clock: () => new Date(), afterMs: abandonAfterMs });
// H18: app.reports rows left `running` by a dead process end `failed` on the same threshold, and their hold (keyed by the report id) is freed.
// It runs even with REPORTS_ENABLED off, so a report left over from a boot with reports on still gets closed.
startStaleReportSweeper({ reports: pgReportStore(pool), spend: pgSpendStore(pool), clock: () => new Date(), afterMs: abandonAfterMs });
mastraRef = mastra;
