import { Memory } from "@mastra/memory";
import { createPool } from "../db";
import { readAgentsConfig } from "../config";
import { createBriefFromSiteWorkflow } from "../brief/workflow";
import { createRealBriefDeps } from "../brief/real";
import { createRealInsightDeps } from "../insights/real";
import { createInsightWorkflows } from "../insights/workflows";
import { createRealListenerDeps } from "../listener/real";
import { createListenerWorkflow } from "../listener/workflow";
import { createBriefService, pgBriefStore } from "../brief/service";
import { assertJudgeIndependent, modelFor } from "../models";
import { createOnboardingAgents, createRealOnboardingDeps, siteReader } from "../onboarding/real";
import { createOnboardingRoutes } from "../onboarding/routes";
import { createOnboardingTurnWorkflow } from "../onboarding/workflow";
import { createPromptSuggesterAgent, makeSuggestPrompts } from "../visibility/prompt-suggester";
import { createVisibilityRoutes } from "../visibility/routes";
import { pgVisStore } from "../visibility/store-pg";
import { buildMastra } from "./factory";
import { installModelCallProfiler } from "../profile";
import { createStorage } from "./storage";

installModelCallProfiler(); // no-op unless PROFILE_STAGES=1 outside production
const config = readAgentsConfig(process.env);
assertJudgeIndependent();

// Every call is time-boxed (src/db.ts); the Mastra store gets its own pool so its memory reads obey the same limits.
const pool = createPool(config.databaseUrl);
const storage = createStorage(config.databaseUrl, { pool: createPool(config.databaseUrl) });
const brief = createRealBriefDeps({ pool });

const onboardingAgents = createOnboardingAgents();
const onboardingDeps = createRealOnboardingDeps({
  pool,
  memory: new Memory({ storage, options: { lastMessages: 6 } }),
  agents: onboardingAgents,
  readSite: siteReader(createBriefFromSiteWorkflow(brief) as never),
});
const listenerDeps = createRealListenerDeps({ pool }); // undefined unless LISTENER_REPLAY_DIR points at saved runs
const insightDeps = createRealInsightDeps({ pool }); // undefined unless INSIGHTS_ENABLED=1
const studioUser = process.env.MASTRA_STUDIO_USER?.trim() || undefined;
const onboardingWorkflow = createOnboardingTurnWorkflow(onboardingDeps);
const visibilityRoutes = createVisibilityRoutes({
  store: pgVisStore(pool),
  briefs: createBriefService(pgBriefStore(pool)),
  suggestPrompts: makeSuggestPrompts(createPromptSuggesterAgent(modelFor("cheap"))), // the model is called only when a founder seeds
  internalToken: config.internalToken,
});

export const mastra = buildMastra({
  brief: { deps: brief, agents: { briefExtractor: brief.agents.extractor, briefSuggester: brief.agents.suggester } },
  onboarding: {
    routes: createOnboardingRoutes(onboardingDeps, config.internalToken, onboardingWorkflow),
    workflow: onboardingWorkflow,
    // Registered agents are callable through Mastra's own REST routes, which skip the Guide's guards and caps: Studio (dev) only.
    agents: studioUser ? { onboardingUnderstand: onboardingAgents.understandPlain, onboardingRespond: onboardingAgents.respond, onboardingInfer: onboardingAgents.infer } : {},
  },
  visibility: { routes: visibilityRoutes },
  listener: listenerDeps ? { workflow: createListenerWorkflow(listenerDeps) } : undefined,
  insights: insightDeps
    ? {
        workflows: createInsightWorkflows(insightDeps),
        // Registered agents are callable through Mastra's own REST routes without the run's request context and budget: Studio (dev) only.
        agents: studioUser ? { insightSegments: insightDeps.agents.segments, insightObjections: insightDeps.agents.objections, insightExplore: insightDeps.agents.explore, insightThemeLabeller: insightDeps.labeller, insightQuoteMiner: insightDeps.miner } : {},
      }
    : undefined,
  storage,
  model: modelFor("cheap"),
  internalToken: config.internalToken,
  studioUser,
});
