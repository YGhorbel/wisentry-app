import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleAuth } from "@/server/auth/handlers";

export async function GET(request: Request, ctx: { params: Promise<{ action: string }> }) {
  await connection(); // per-request: never prerendered, never cached
  const { action } = await ctx.params;
  return handleAuth(request, action, { env: process.env, agents: readAgentsClientConfig(process.env) });
}
