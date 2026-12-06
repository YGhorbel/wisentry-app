import "server-only";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { DashboardSource, SourceMode } from "@/lib/dashboard/source/types";
import { requestSession } from "@/server/agents/request-session";
import type { Session } from "@/server/agents/session";
import { readDashboardConfig } from "./config";
import { createLiveSource } from "./live";

/**
 * Sample mode needs no sign-in (the page is public sample data). Live mode uses the request's session (A2): the signed-in founder's
 * `proj-<userId>` once sign-in is configured, the fixed dev session only in development without sign-in. No session rejects.
 */
export async function resolveSession(env: Record<string, string | undefined>, request: Request): Promise<Session> {
  if (readDashboardConfig(env).source !== "live") return { userId: "sample", projectId: "sample" };
  const session = await requestSession(request, env);
  if (!session) throw new Error("no session");
  return session;
}

export const currentMode = (env: Record<string, string | undefined>): SourceMode => readDashboardConfig(env).source;

export function sourceFor(env: Record<string, string | undefined>, session: Session): DashboardSource {
  const cfg = readDashboardConfig(env);
  return cfg.source === "live" && cfg.agents ? createLiveSource({ cfg: cfg.agents, session }) : sampleSource;
}
