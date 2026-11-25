import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { recordCapabilityMiss } from "@/server/agents/capability-miss";
import { readClassView } from "@/server/agents/project-class";
import { sourceFor } from "@/server/dashboard/source";
import { handleAsk } from "@/server/studio/ask";

/** The v0 ask route (H28). A static segment, so it wins over the `[[...path]]` Studio gateway beside it. POST only. */
export async function POST(request: Request) {
  await connection(); // per-request: never prerendered at build time, never cached
  const agents = readAgentsClientConfig(process.env);
  // Founder chat step 3: an ask the chat cannot answer is counted on the agents server, fire-and-forget (no-op without agents config).
  // C5: the class view is read here so a widget the project's class hides answers not_in_class and is counted (null without config).
  return handleAsk(request, {
    env: process.env, sourceFor,
    recordMiss: (session, m) => recordCapabilityMiss(agents, session, m),
    classView: (session) => readClassView(agents, session),
  });
}
