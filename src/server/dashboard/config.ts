import "server-only";
import { readAgentsClientConfig, type AgentsClientConfig } from "@/server/agents/client";
import type { SourceMode } from "@/lib/dashboard/source/types";

export type DashboardConfig = { source: SourceMode; agents: AgentsClientConfig | null };

/**
 * DASHBOARD_SOURCE picks where the dashboard reads from: "sample" (default) or "live" (our backend).
 * Live is refused in production until real sign-in exists (brick 8, D3), and it needs the agents server settings.
 */
export function readDashboardConfig(env: Record<string, string | undefined>): DashboardConfig {
  const raw = env.DASHBOARD_SOURCE?.trim();
  if (raw && raw !== "sample" && raw !== "live") throw new Error('DASHBOARD_SOURCE must be "sample" or "live"');
  if (raw !== "live") return { source: "sample", agents: null };
  if (env.DEPLOY_ENV === "production") throw new Error("DASHBOARD_SOURCE=live is not allowed in production yet (needs real sign-in, brick 8)");
  const agents = readAgentsClientConfig(env);
  if (!agents) throw new Error("DASHBOARD_SOURCE=live needs AGENTS_URL and MASTRA_INTERNAL_TOKEN");
  return { source: "live", agents: { ...agents, timeoutMs: 5_000 } };
}
