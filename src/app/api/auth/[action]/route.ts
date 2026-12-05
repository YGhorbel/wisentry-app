import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleAuth } from "@/server/auth/handlers";
import { handleMagic } from "@/server/auth/magic";
import { authMode } from "@/server/auth/mode";

/** Cognito (GET login | callback, POST logout) when configured; magic link (D3, development only) when AUTH_SESSION_SECRET is set; else 404. */
async function dispatch(request: Request, ctx: { params: Promise<{ action: string }> }) {
  await connection(); // per-request: never prerendered, never cached
  const { action } = await ctx.params;
  const deps = { env: process.env, agents: readAgentsClientConfig(process.env) };
  return authMode(process.env) === "magic" ? handleMagic(request, action, deps) : handleAuth(request, action, deps);
}

export const GET = dispatch;
export const POST = dispatch;
