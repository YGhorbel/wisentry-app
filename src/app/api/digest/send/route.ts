import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleDigestSend } from "@/server/digest/trigger";

/** A8: the development-only "Send now" digest trigger (404 outside development). */
const run = async (request: Request) => {
  await connection(); // per-request: never prerendered at build time, never cached
  return handleDigestSend(request, { env: process.env, agents: readAgentsClientConfig(process.env) });
};
export const GET = run;
export const POST = run;
