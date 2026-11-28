import { connection } from "next/server";
import { readAgentsClientConfig } from "@/server/agents/client";
import { RunsPage } from "./RunsPage";

/** H5: live only in the dev Studio with the agents server configured. Anything else keeps the labelled sample. */
export const runsLive = (env: Record<string, string | undefined>): boolean => env.DEPLOY_ENV === "development" && readAgentsClientConfig(env) !== null;

/** Reads the env per request (never at build time) and tells the client page whether to call the gateway. */
export async function RunsPageLoader() {
  await connection();
  return <RunsPage live={runsLive(process.env)} />;
}
