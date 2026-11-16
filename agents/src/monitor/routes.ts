import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { ObservationStore } from "./observations";
import { evaluateTheme } from "./rules";
import type { AlertRow, AlertStatus, MonitorStore } from "./run-store";
import type { MonitorResult } from "./run";
import type { ThemeStore } from "./store";
import { thresholdsFromEnv, type Thresholds } from "./thresholds";

const STATUS = new Set<AlertStatus>(["routed", "counted", "suppressed"]);
const Limit = z.coerce.number().int().min(1).max(200).default(50);
const SERIES_DAYS = 28;

export type MonitorRouteDeps = {
  store: MonitorStore; themes: ThemeStore; obs: ObservationStore; internalToken: string; clock: () => Date; thresholds?: Thresholds;
  /** POST /monitor/run (a manual run): present only outside production. */
  run?: (projectId: string) => Promise<MonitorResult>;
};

const alertView = (a: AlertRow) => ({ id: a.id, rule: a.rule, subjectKind: a.subjectKind, subjectId: a.subjectId, day: a.day, before: a.before, after: a.after, evidenceIds: a.evidenceIds, status: a.status, ...(a.reason ? { reason: a.reason } : {}), createdAt: a.createdAt });

/** GET /monitor/themes (each theme with its trend verdict and last 28 days), GET /monitor/alerts, POST /monitor/run. Numbers and ids; a theme's short label is the only text. */
export function createMonitorRoutes(deps: MonitorRouteDeps) {
  const identity = (c: { req: { header(n: string): string | undefined } }) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  const routes = [
    registerApiRoute("/monitor/themes", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      try {
        const t = deps.thresholds ?? thresholdsFromEnv();
        const today = deps.clock().toISOString().slice(0, 10);
        const from = new Date(Date.parse(`${today}T00:00:00Z`) - (SERIES_DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
        const obs = await deps.obs.listAll(id.projectId, from);
        const themes = (await deps.themes.listActive(id.projectId)).map((th) => {
          const series = obs.get(th.id) ?? [];
          const v = evaluateTheme(series, today, t);
          return { id: th.id, ...(th.label ? { label: th.label } : {}), size: th.size, firstDay: th.firstDay, lastDay: th.lastDay, recurring: v.recurring, growing: v.growing, flags: v.flags, numbers: v.numbers, series: series.map((o) => ({ day: o.day, items: o.items, sources: o.sources })) };
        });
        return c.json({ today, themes });
      } catch (e) { logFailure("monitor.themes", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/monitor/alerts", { method: "GET", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      const q = new URL(c.req.url).searchParams;
      const status = q.get("status") ?? undefined;
      const limit = Limit.safeParse(q.get("limit") ?? undefined);
      if ((status && !STATUS.has(status as AlertStatus)) || !limit.success) return c.json({ error: "Invalid request" }, 400);
      try { return c.json({ alerts: (await deps.store.listAlerts(id.projectId, { status: status as AlertStatus | undefined, limit: limit.data })).map(alertView) }); }
      catch (e) { logFailure("monitor.alerts", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
  if (deps.run) {
    const run = deps.run;
    routes.push(registerApiRoute("/monitor/run", { method: "POST", handler: async (c) => {
      const id = identity(c); if (!id) return c.json({ error: "Forbidden" }, 403);
      try { const r = await run(id.projectId); return c.json({ runId: r.runId, status: r.status, ...(r.stopReason ? { stopReason: r.stopReason } : {}), counts: r.counts }, 202); }
      catch (e) { logFailure("monitor.run.route", e); return c.json({ error: "Unavailable" }, 503); }
    } }));
  }
  return routes;
}
