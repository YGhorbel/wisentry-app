import "server-only";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { DashboardSource, SourceMode } from "@/lib/dashboard/source/types";
import { getSession, type Session } from "@/server/agents/session";
import { readDashboardConfig } from "./config";
import { createLiveSource } from "./live";

/** Sample mode needs no sign-in (the page is public sample data); live mode uses the dev-only session until real auth lands. */
export function resolveSession(env: Record<string, string | undefined>): Session {
  return readDashboardConfig(env).source === "live" ? getSession(env) : { userId: "sample", projectId: "sample" };
}

export const currentMode = (env: Record<string, string | undefined>): SourceMode => readDashboardConfig(env).source;

export function sourceFor(env: Record<string, string | undefined>, session: Session): DashboardSource {
  const cfg = readDashboardConfig(env);
  return cfg.source === "live" && cfg.agents ? createLiveSource({ cfg: cfg.agents, session }) : sampleSource;
}
