import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleStudio } from "@/server/agents/studio";

type Ctx = { params: Promise<{ path?: string[] }> };
const run = async (request: Request, ctx: Ctx) => {
  await connection(); // per-request: never prerendered at build time, never cached
  const { path } = await ctx.params;
  return handleStudio(request, path ?? [], { env: process.env, config: readAgentsClientConfig(process.env) });
};
// Read-only (lists, usage, page-watch count, runs and one run, the decision log): every other method falls through to a 404 inside the handler.
export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
