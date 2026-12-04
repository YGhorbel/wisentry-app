import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleProjectClass } from "@/server/agents/project-class";

const run = async (request: Request) => {
  await connection(); // per-request: never prerendered at build time, never cached
  return handleProjectClass(request, { env: process.env, config: readAgentsClientConfig(process.env) });
};
// Only GET and POST are handled; the other methods fall through to a 404 inside the handler.
export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
