import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { handleVisibilityRun } from "@/server/agents/visibility-run";

/** "Run now" on /studio/runs (A7): POST only, development only. No query returns the quote; `?confirm=1` starts the dev stub run. */
export async function POST(request: Request) {
  await connection(); // per-request: never prerendered at build time, never cached
  return handleVisibilityRun(request, { env: process.env, config: readAgentsClientConfig(process.env) });
}
