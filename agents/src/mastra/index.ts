import { readAgentsConfig } from "../config";
import { assertJudgeIndependent, modelFor } from "../models";
import { buildMastra } from "./factory";
import { createStorage } from "./storage";

const config = readAgentsConfig(process.env);
assertJudgeIndependent();

export const mastra = buildMastra({
  storage: createStorage(config.databaseUrl),
  model: modelFor("cheap"),
  internalToken: config.internalToken,
  studioUser: process.env.MASTRA_STUDIO_USER?.trim() || undefined,
});
