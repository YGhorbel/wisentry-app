import { Agent } from "@mastra/core/agent";
import { Memory } from "@mastra/memory";
import type { MastraModelConfig } from "@mastra/core/llm";
import { resolveModel } from "../../bedrock-model";
import { answerShapeScorer } from "../scorers/answer-shape";

/** Brick 1 smoke-test agent: no tools, short history, bounded steps and time. */
export function createHelloAgent(model: MastraModelConfig) {
  return new Agent({
    id: "hello",
    name: "Hello",
    description: "Replies with a short friendly greeting. Used to prove the stack end to end.",
    instructions: "You are a test agent. Reply in one or two short sentences.",
    model: resolveModel(model),
    memory: new Memory({ options: { lastMessages: 10 } }),
    scorers: { answerShape: { scorer: answerShapeScorer, sampling: { type: "ratio", rate: process.env.DEPLOY_ENV === "production" ? 0 : 1 } } },
    defaultOptions: { maxSteps: 2, modelSettings: { timeout: { totalMs: 60_000, stepMs: 45_000 } } },
  });
}
