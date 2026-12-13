import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleFirstRunClass } from "@/server/agents/first-run";

const run = async (request: Request) => {
  await connection(); // per-request: never prerendered at build time, never cached
  return handleFirstRunClass(request, { env: process.env, config: readAgentsClientConfig(process.env) });
};
// Only POST is handled; the other methods fall through to a 404 inside the handler.
export const GET = run;
export const POST = run;
export const PUT = run;
export const PATCH = run;
export const DELETE = run;
