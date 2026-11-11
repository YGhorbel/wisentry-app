import pg from "pg";
import { readAgentsConfig } from "../config";
import { createRealBriefDeps } from "../brief/real";
import { assertJudgeIndependent, modelFor } from "../models";
import { buildMastra } from "./factory";
import { createStorage } from "./storage";

const config = readAgentsConfig(process.env);
assertJudgeIndependent();

const brief = createRealBriefDeps({ pool: new pg.Pool({ connectionString: config.databaseUrl, max: 5 }) });

export const mastra = buildMastra({
  brief: { deps: brief, agents: { briefExtractor: brief.agents.extractor, briefSuggester: brief.agents.suggester } },
  storage: createStorage(config.databaseUrl),
  model: modelFor("cheap"),
  internalToken: config.internalToken,
  studioUser: process.env.MASTRA_STUDIO_USER?.trim() || undefined,
});
