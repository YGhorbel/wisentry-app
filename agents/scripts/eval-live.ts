// The one small real-model run: the cheap tier answers, the detector tier (another model family) scores. Both on Amazon Bedrock.
// Usage: npm run eval:live  (needs AWS credentials: AWS_PROFILE and AWS_REGION, or a task role)
import { createScorer, runEvals } from "@mastra/core/evals";
import { InMemoryStore } from "@mastra/core/storage";
import { z } from "zod";
import { assertBedrockOnly, assertJudgeIndependent, modelFor } from "../src/models";
import { resolveModel } from "../src/bedrock-model";
import { buildMastra } from "../src/mastra/factory";

assertBedrockOnly();
assertJudgeIndependent();
const generator = modelFor("cheap");
const judge = modelFor("judge");

const friendly = createScorer({
  id: "friendly-greeting",
  description: "Is the reply a short, friendly greeting? (binary)",
  type: "agent",
  judge: { model: resolveModel(judge), instructions: "You are a strict grader. Answer with the schema only." },
})
  .analyze({
    description: "Judge the reply",
    outputSchema: z.object({ friendly: z.boolean(), short: z.boolean() }),
    createPrompt: ({ run }) => `User said: ${JSON.stringify(run.input)}\nReply: ${JSON.stringify(run.output)}\nIs the reply friendly, and at most two short sentences?`,
  })
  .generateScore(({ results }) => (results.analyzeStepResult.friendly && results.analyzeStepResult.short ? 1 : 0));

const mastra = buildMastra({ storage: new InMemoryStore() as never, model: generator, internalToken: "x".repeat(32) });
const data = ["Hi!", "Hello, who are you?", "Good morning", "Say hello to a founder", "Hey there"].map((input) => ({ input }));

const result = await runEvals({
  target: mastra.getAgent("hello"),
  data,
  scorers: [friendly],
  gates: [mastra.getScorer("answer-shape")],
  concurrency: 1,
});
console.log(JSON.stringify({ generator, judge, verdict: result.verdict, scores: result.scores, items: result.summary.totalItems }, null, 2));
