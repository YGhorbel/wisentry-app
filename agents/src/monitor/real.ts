import type pg from "pg";
import { labelTheme } from "../insights/label";
import { shortlist } from "../insights/quotes";
import type { InsightWorkflowDeps } from "../insights/workflows";
import { pgLeases } from "../lease";
import { CONSENT_VERSION } from "../projects/access";
import type { ProjectStore } from "../projects/store";
import { pgVisStore } from "../visibility/store-pg";
import { pgInboxStore } from "../inbox/store";
import { routeAlertToInbox } from "./inbox";
import { FEED_MANIFEST } from "../feeds/manifest";
import { eventCandidates, ingestFeeds, pgEventStore } from "../feeds/events";
import { liveFeedText } from "../feeds/live";
import { pgObservationStore } from "./observations";
import type { MonitorDeps } from "./run";
import { pgMonitorStore } from "./run-store";
import { pgPendingPosts, pgThemeStore } from "./store-pg";


/**
 * Production-shaped wiring for the monitor. Returns undefined unless the insight modes are on (INSIGHTS_ENABLED=1): the monitor reuses their ledger,
 * embedder, labeller and spend wiring, so it is off wherever they are off. In production a scheduled run also needs the owner's consent.
 */
export function createRealMonitorDeps(opts: { pool: pg.Pool; insight: InsightWorkflowDeps | undefined; projects: ProjectStore; env?: Record<string, string | undefined> }): MonitorDeps | undefined {
  const { insight, pool } = opts;
  if (!insight) return undefined;
  const env = opts.env ?? process.env;
  const vis = pgVisStore(pool);
  const events = pgEventStore(pool);
  const cleared = FEED_MANIFEST.filter((f) => f.termsStatus === "cleared");
  return {
    ledger: insight.ledger, themes: pgThemeStore(pool), obs: pgObservationStore(pool), store: pgMonitorStore(pool),
    vis, leases: pgLeases(pool), clock: () => new Date(),
    events: eventCandidates(events),
    // No feed is read until the founder has cleared one in the manifest: with an empty manifest nothing here touches the network.
    ...(cleared.length > 0 ? { ingest: (projectId: string) => ingestFeeds({ ledger: insight.ledger, events, feeds: cleared, getText: liveFeedText(), entities: (p) => vis.listEntities(p), clock: () => new Date() }, projectId) } : {}),
    route: routeAlertToInbox(pgInboxStore(pool), () => new Date()),
    pending: pgPendingPosts(pool), embedder: insight.embedder, embedStatus: insight.embedStatus, embedSpace: insight.embedSpace, spend: insight.spend, price: insight.price,
    nameTheme: async ({ projectId, evidenceIds, budget }) => {
      const short = await shortlist(insight.ledger, projectId, evidenceIds, 8);
      const r = await labelTheme(insight.labeller, { id: "-", quotes: short }, { projectId, budget });
      return r.kind === "ok" ? r.label : undefined;
    },
    ...(env.DEPLOY_ENV === "development" ? {} : {
      mayRun: async (projectId: string) => { const owner = await opts.projects.owner(projectId); return !!owner && (await opts.projects.hasConsent(owner, "privacy", CONSENT_VERSION)); },
    }),
  };
}
