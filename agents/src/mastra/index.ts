import { Memory } from "@mastra/memory";
import pg from "pg";
import { readAgentsConfig } from "../config";
import { createBriefFromSiteWorkflow } from "../brief/workflow";
import { createRealBriefDeps } from "../brief/real";
import { assertJudgeIndependent, modelFor } from "../models";
import { createOnboardingAgents, createRealOnboardingDeps, siteReader } from "../onboarding/real";
import { createOnboardingRoutes } from "../onboarding/routes";
import { createOnboardingTurnWorkflow } from "../onboarding/workflow";
import { buildMastra } from "./factory";
import { createStorage } from "./storage";

const config = readAgentsConfig(process.env);
assertJudgeIndependent();

const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 5 });
// An idle client dies when the database restarts. Without a listener Node treats that as unhandled and the whole server exits.
// The pool discards the client and reconnects on the next checkout, so a restart costs one failed turn, not the process.
pool.on("error", (e) => console.warn(JSON.stringify({ level: "warn", step: "pool.idle", errClass: e instanceof Error ? e.name : "unknown" })));
const storage = createStorage(config.databaseUrl);
const brief = createRealBriefDeps({ pool });

const onboardingAgents = createOnboardingAgents();
const onboardingDeps = createRealOnboardingDeps({
  pool,
  memory: new Memory({ storage, options: { lastMessages: 6 } }),
  agents: onboardingAgents,
  readSite: siteReader(createBriefFromSiteWorkflow(brief) as never),
});
const studioUser = process.env.MASTRA_STUDIO_USER?.trim() || undefined;
const onboardingWorkflow = createOnboardingTurnWorkflow(onboardingDeps);

export const mastra = buildMastra({
  brief: { deps: brief, agents: { briefExtractor: brief.agents.extractor, briefSuggester: brief.agents.suggester } },
  onboarding: {
    routes: createOnboardingRoutes(onboardingDeps, config.internalToken, onboardingWorkflow),
    workflow: onboardingWorkflow,
    // Registered agents are callable through Mastra's own REST routes, which skip the Guide's guards and caps: Studio (dev) only.
    agents: studioUser ? { onboardingUnderstand: onboardingAgents.understandPlain, onboardingRespond: onboardingAgents.respond, onboardingInfer: onboardingAgents.infer } : {},
  },
  storage,
  model: modelFor("cheap"),
  internalToken: config.internalToken,
  studioUser,
});
