import type { AgentsClientConfig } from "@/server/agents/client";
import type { Session } from "@/server/agents/session";
import type { DashboardSource, Sourced } from "@/lib/dashboard/source/types";
import { agentsGetJson } from "./live";
import { ListenerMentionsReply, MonitorAlertsReply } from "./monitor-schema";

type MonitorDeps = { cfg: AgentsClientConfig; session: Session; fetchFn?: typeof fetch; now?: () => Date };

const empty = (): Sourced<never> => ({ status: "empty", mode: "live", reason: "no_data" });
const HTTP = /^https?:\/\//i;
const newest = (xs: string[]) => xs.slice().sort().at(-1)!;

/**
 * Live loaders for the board's monitor digest and Listener posts (A6). A 404 is "no data": the monitor routes only exist
 * once the monitor is on, and a project with no Listener run has no posts. No logging here: the section loader logs ids,
 * status and counts only, so no title, URL or community leaves this file. A post whose link is not http(s) is dropped.
 */
export function liveMonitor(deps?: MonitorDeps): Pick<DashboardSource, "monitorAlerts" | "listenerMentions"> {
  return {
    monitorAlerts: async () => {
      if (!deps) return empty();
      const r = await agentsGetJson(deps.cfg, deps.session, "/monitor/alerts?limit=50", MonitorAlertsReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found" || r.data.alerts.length === 0) return empty();
      const today = (deps.now ?? (() => new Date()))().toISOString().slice(0, 10);
      return { status: "ok", mode: "live", isSample: false, asOf: newest(r.data.alerts.map((a) => a.createdAt)), data: { alerts: r.data.alerts, today } };
    },
    listenerMentions: async () => {
      if (!deps) return empty();
      const r = await agentsGetJson(deps.cfg, deps.session, "/monitor/mentions?limit=20", ListenerMentionsReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found") return empty();
      const mentions = r.data.mentions.filter((m) => HTTP.test(m.url));
      if (mentions.length === 0) return empty();
      return { status: "ok", mode: "live", isSample: false, asOf: newest(mentions.map((m) => m.firstSeenAt)), data: { mentions } };
    },
  };
}
