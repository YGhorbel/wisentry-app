import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { authMode } from "@/server/auth/mode";
import { RunsPage } from "./RunsPage";

/** H5: live once a sign-in or the dev session guards the Studio (D3) and the agents server is configured. Anything else keeps the labelled sample. */
export const runsLive = (env: Record<string, string | undefined>): boolean => authMode(env) !== "none" && readAgentsClientConfig(env) !== null;

/** Reads the env per request (never at build time) and tells the client page whether to call the gateway. */
export async function RunsPageLoader() {
  await connection();
  return <RunsPage live={runsLive(process.env)} />;
}
