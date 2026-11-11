import { readAgentsClientConfig } from "@/server/agents/client";
import { handleTurn } from "@/server/agents/onboarding";

export async function POST(request: Request) {
  return handleTurn(request, { env: process.env, config: readAgentsClientConfig(process.env) });
}
