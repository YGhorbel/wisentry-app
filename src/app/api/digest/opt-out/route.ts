import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleDigestOptOut } from "@/server/digest/opt-out";

/** A8: the digest's opt-out link (GET confirms, POST opts out). */
const run = async (request: Request) => {
  await connection(); // per-request: never prerendered at build time, never cached
  return handleDigestOptOut(request, { env: process.env, agents: readAgentsClientConfig(process.env) });
};
export const GET = run;
export const POST = run;
