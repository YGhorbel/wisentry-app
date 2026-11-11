import { readAgentsClientConfig } from "@/server/agents/client";
import { handleHello } from "@/server/agents/hello";

export async function POST(request: Request) {
  return handleHello(request, { env: process.env, config: readAgentsClientConfig(process.env) });
}
