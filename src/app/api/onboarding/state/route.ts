import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleState } from "@/server/agents/onboarding";

export async function GET(request: Request) {
  await connection(); // per-request: never prerendered at build time, never cached
  return handleState(request, { env: process.env, config: readAgentsClientConfig(process.env) });
}
