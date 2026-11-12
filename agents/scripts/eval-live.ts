// The one small real-model run: generator (Ollama Cloud) answers, a judge on a different provider (Gemini) scores.
// Usage: npm run eval:live  (needs OLLAMA_API_KEY and GOOGLE_GENERATIVE_AI_API_KEY in the environment)
import { createScorer, runEvals } from "@mastra/core/evals";
import { InMemoryStore } from "@mastra/core/storage";
import { z } from "zod";
import { assertJudgeIndependent, modelFor } from "../src/models";
import { resolveModel } from "../src/bedrock-model";
import { buildMastra } from "../src/mastra/factory";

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
