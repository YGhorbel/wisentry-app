import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleMonitor } from "@/server/agents/monitor";

type Ctx = { params: Promise<{ path?: string[] }> };
const run = async (request: Request, ctx: Ctx) => {
  await connection(); // per-request: never prerendered at build time, never cached
  const { path } = await ctx.params;
  return handleMonitor(request, path ?? [], { env: process.env, config: readAgentsClientConfig(process.env) });
};
export const GET = run;
export const POST = run;
