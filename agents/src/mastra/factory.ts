import type { MonitorWorkflow } from "../monitor/workflow";
import type { ReportWorkflow } from "../report/workflow";
import type { SeoWorkflows } from "../seo/workflow";
import type { PageWatchWorkflow } from "../pagewatch/workflow";
import { Mastra } from "@mastra/core/mastra";
import { SimpleAuth, registerApiRoute, type Middleware } from "@mastra/core/server";
import { MASTRA_RESOURCE_ID_KEY } from "@mastra/core/request-context";
import type { MastraCompositeStore } from "@mastra/core/storage";
import type { MastraModelConfig } from "@mastra/core/llm";
import { PinoLogger } from "@mastra/loggers";
import { MastraStorageExporter, Observability, SensitiveDataFilter } from "@mastra/observability";
import { hasValidToken, resolveTrustedUser } from "../auth";
import { RedactSpanText, keepTraceText } from "./redact-spans";
import { createAccessMiddleware, createConsentRoutes, createProjectRoutes } from "../projects/access";
import { createProjectSiteRoutes } from "../projects/site-routes";
import type { ProjectSiteService } from "../projects/site";
import type { ProjectStore } from "../projects/store";
import { createHelloAgent } from "./agents/hello";
import { answerShapeScorer } from "./scorers/answer-shape";
import { createBriefFromSiteWorkflow, type BriefDeps } from "../brief/workflow";
import type { Agent } from "@mastra/core/agent";
import type { ApiRoute } from "@mastra/core/server";
import type { OnboardingTurnWorkflow } from "../onboarding/workflow";
import type { ListenerWorkflow } from "../listener/workflow";
import type { InsightWorkflows } from "../insights/workflows";
import type { VisibilityWorkflow } from "../visibility/workflow";

export type MastraDeps = {
  storage: MastraCompositeStore;
  model: MastraModelConfig;
  internalToken: string;
  /** Dev only: lets a token holder without the user header (Studio) act as this user. Never set in compose or production. */
  studioUser?: string;
  /** Project ownership, consent and the closed built-in workflow routes (brick 8b). Absent only in unit tests that build a bare server. */
  /** Data requests (brick 8c). */
  privacy?: { routes: ApiRoute[] };
  /** The approval inbox and the explore start route (brick 8d). */
  inbox?: { routes: ApiRoute[] };
  access?: { store: ProjectStore; autoCreate: boolean; devConsentUser?: string; onConsented?: (projectId: string) => Promise<void>; /** GET and PUT /projects/site. */ siteService?: ProjectSiteService };
  /** Brief pipeline dependencies; `agents` are registered so Studio can show them. */
  brief?: { deps: BriefDeps; agents?: Record<string, Agent> };
  /** Onboarding Guide: its routes and the agents to show in Studio. */
  onboarding?: { routes: ApiRoute[]; workflow: OnboardingTurnWorkflow; agents?: Record<string, Agent> };
  /** Listener workflow (brick 5). Registered only when a source is configured; no schedule is created here. */
  listener?: { workflow: ListenerWorkflow };
  /** Insight modes (brick 6). Registered only when INSIGHTS_ENABLED=1; agents are shown in Studio only. */
  insights?: { workflows: InsightWorkflows; agents?: Record<string, Agent> };
  /** AI visibility settings, entities and prompts (V2-b). Routes only; the run workflow arrives in V2-c. */
  visibility?: { routes: ApiRoute[]; workflow?: VisibilityWorkflow };
  /** Evidence report routes and the reportRun workflow they start (brick 7, H18). Present only when REPORTS_ENABLED=1. */
  reports?: { routes: ApiRoute[]; workflow?: ReportWorkflow };
  /** Monitoring and alerts (step J). Present only where the insight modes are on. */
  monitor?: { routes: ApiRoute[]; workflow: MonitorWorkflow };
  /** GET /monitor/mentions: the Listener's newest posts for the board (A6). A read of stored rows, so it needs no model and no insights. */
  mentions?: { routes: ApiRoute[] };
  /** `workflows` (seoCrawlRun, gscPullRun) are present only when SEO_SCHEDULES_ENABLED is on. */
  seo?: { routes: ApiRoute[]; workflows?: SeoWorkflows };
  /** Competitor page watch routes (GTM D3). */
  pageWatch?: { routes: ApiRoute[]; workflow?: PageWatchWorkflow };
  traffic?: { routes: ApiRoute[] };
  /** Studio read-only lists: scheduled jobs and plugin status (ST3). */
  studio?: { routes: ApiRoute[] };
  /** D3 magic-link sign-in for the Next gateway (POST /auth/link, /auth/redeem). Not wired in production. */
  signin?: { routes: ApiRoute[] };
  /** A3: GET /projects/first-run, the first run's status. Not wired in production. */
  firstRun?: { routes: ApiRoute[] };
  /** A8: POST /digest/build and /digest/opt-out for the Next gateway (it sends the mail). Not wired in production. */
  digest?: { routes: ApiRoute[] };
};

/** H23: every MCP route Mastra mounts answers 404 (tests/mcp-off.test.ts). */
const MCP_PATHS = ["/api/mcp", "/api/mcp/*", "/api/stored/mcp-clients", "/api/stored/mcp-clients/*"];

/** Wires everything. Dependencies are injected so tests run with fakes (pattern of JoinDeps in the web app). */
export function buildMastra({ storage, model, internalToken, studioUser, brief, onboarding, listener, insights, visibility, reports, access, privacy, inbox, monitor, mentions, seo, traffic, pageWatch, studio, signin, firstRun, digest }: MastraDeps) {
  return new Mastra({
    agents: { hello: createHelloAgent(model), ...(brief?.agents ?? {}), ...(onboarding?.agents ?? {}), ...(insights?.agents ?? {}) },
    workflows: { ...(brief ? { briefFromSite: createBriefFromSiteWorkflow(brief.deps) } : {}), ...(onboarding ? { onboardingTurn: onboarding.workflow } : {}), ...(visibility?.workflow ? { visibilityRun: visibility.workflow } : {}), ...(listener ? { listenerRun: listener.workflow } : {}), ...(reports?.workflow ? { reportRun: reports.workflow } : {}),...(monitor ? { monitorRun: monitor.workflow } : {}), ...(pageWatch?.workflow ? { pageWatchRun: pageWatch.workflow } : {}), ...(seo?.workflows ?? {}), ...(insights?.workflows ?? {}) },
    scorers: { "answer-shape": answerShapeScorer },
    storage,
    logger: new PinoLogger({ name: "wisentry-agents", level: "info" }),
    observability: new Observability({
      configs: {
        default: {
          serviceName: "wisentry-agents",
          logging: { enabled: false }, // Mastra's own log lines are not forwarded into stored traces: they can echo model or tool text (review, brick 8)
          exporters: [new MastraStorageExporter()],
          spanOutputProcessors: keepTraceText() ? [new SensitiveDataFilter()] : [new SensitiveDataFilter(), new RedactSpanText()] as never, // finding 7: no message text in traces
        },
      },
    }),
    server: {
      host: "0.0.0.0",
      auth: new SimpleAuth({ tokens: { [internalToken]: { id: "gateway" } } }),
      // H23: no MCP. `ServerMCPConfig.enabled` (@mastra/core server/types.d.ts) defaults to "dev", which serves /api/mcp under
      // `mastra dev` and whenever server.auth is set; false never serves it. Connecting any MCP server needs another founder yes.
      mcp: { enabled: false },
      middleware: [
        // `mcp.enabled` does not cover the MCP registry (/api/mcp/v0/servers, /api/mcp/:serverId/*) or the stored MCP client configs.
        ...MCP_PATHS.map((path): Middleware => ({ path, handler: async (c) => c.json({ error: "Not Found" }, 404) })),
        ...(access ? [{ path: "/*", handler: createAccessMiddleware({ ...access, internalToken, studio: !!studioUser }) as never }] : []),
        {
          path: "/api/*",
          handler: async (c, next) => {
            const auth = c.req.header("authorization");
            const user = resolveTrustedUser(auth, c.req.header("x-wisentry-user"), internalToken);
            if (user) c.get("requestContext").set(MASTRA_RESOURCE_ID_KEY, user);
            // A caller with the token must name a valid user; without the token, Mastra's own auth answers 401.
            else if (hasValidToken(auth, internalToken) && studioUser) c.get("requestContext").set(MASTRA_RESOURCE_ID_KEY, studioUser);
            else if (hasValidToken(auth, internalToken)) return c.json({ error: "Missing or invalid user" }, 403);
            await next();
          },
        },
      ],
      apiRoutes: [registerApiRoute("/health", { method: "GET", requiresAuth: false, handler: async (c) => c.json({ ok: true }) }), ...(onboarding?.routes ?? []), ...(visibility?.routes ?? []), ...(reports?.routes ?? []), ...(access ? [...createConsentRoutes({ store: access.store, internalToken, onConsented: access.onConsented }), ...createProjectRoutes({ store: access.store, internalToken }), ...(access.siteService ? createProjectSiteRoutes({ service: access.siteService, internalToken }) : [])] : []), ...(privacy?.routes ?? []), ...(inbox?.routes ?? []), ...(monitor?.routes ?? []), ...(mentions?.routes ?? []), ...(seo?.routes ?? []), ...(traffic?.routes ?? []), ...(pageWatch?.routes ?? []), ...(studio?.routes ?? []), ...(signin?.routes ?? []), ...(firstRun?.routes ?? []), ...(digest?.routes ?? [])],
    },
  });
}
