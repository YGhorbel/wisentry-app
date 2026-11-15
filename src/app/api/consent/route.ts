import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleConsent } from "@/server/agents/consent";

const run = async (request: Request) => {
  await connection(); // per-request: never prerendered at build time, never cached
  return handleConsent(request, { env: process.env, config: readAgentsClientConfig(process.env) });
};
export const GET = run;
export const POST = run;
export const DELETE = run;
