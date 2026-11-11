import { readAgentsClientConfig } from "@/server/agents/client";
import { handleEdit } from "@/server/agents/onboarding";

export async function POST(request: Request) {
  return handleEdit(request, { env: process.env, config: readAgentsClientConfig(process.env) });
}
