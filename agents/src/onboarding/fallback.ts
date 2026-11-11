import type { Brief } from "../brief/schema";
import type { Plan } from "./planner";
import type { AskField } from "./schema";

const QUESTIONS: Record<AskField, string> = {
  product: "What are you building? A sentence is enough.",
  objective: "What do you want to learn first?",
  audience: "Who is it for?",
  problem: "What problem does it solve for them?",
  competitors: "Who do your users use today instead?",
  targetCommunities: "Where do your users talk about this? A subreddit, forum or group works.",
  countries: "Which countries matter most to you?",
  keywords: "Which words would your users use to describe the problem?",
};

const PREFACE = { redirect: "I can only help with setting up your project here.", question: "I can't answer that here, and the workspace covers it." } as const;

/** Form-style wording from templates. Used when the model is down, after a second off-topic message, and at the hard cap. */
export function templateReply(p: Plan, brief: Brief): string {
  const lead = p.preface ? `${PREFACE[p.preface]} ` : "";
  switch (p.action) {
    case "askLink": return "Drop your site link, or describe what you're building in a sentence.";
    case "hardCap": return "That's the limit for this chat. Continue to the workspace and you can edit everything there.";
    case "finalize": return "Filling in the rest from what you've shared.";
    case "offerContinue": return `${lead}That's plenty to start with. Continue whenever you're ready, or tell me more.`;
    case "confirmSite": {
      const one = brief.oneLiner.value ?? brief.product.value;
      return `${lead}Here's what I understood: ${typeof one === "string" ? one : "your product"}. Right?`;
    }
    case "ask": return `${lead}${QUESTIONS[p.field!]}`;
  }
}

export const questionFor = (f: AskField) => QUESTIONS[f];
