import type { AgentsClientConfig } from "@/server/agents/client";
import type { Session } from "@/server/agents/session";
import type { DashboardSource, Sourced } from "@/lib/dashboard/source/types";
import { agentsGetJson } from "./live";
import { AiAccessReply, CompetitorChangesReply, PageWatchesReply, PromptResearchReply } from "./gtm-schema";

type GtmDeps = { cfg: AgentsClientConfig; session: Session; fetchFn?: typeof fetch; now?: () => Date };

const empty = (): Sourced<never> => ({ status: "empty", mode: "live", reason: "no_data" });
const nowIso = (d: GtmDeps) => (d.now ?? (() => new Date()))().toISOString();

/**
 * Live loaders for the GTM features. A 404 is "no data" (for /seo/ai-access: no crawl with the audit yet).
 * No logging here: the section loader logs ids, status and counts only, so no URL, page text or prompt text leaves this file.
 * An unreadable robots.txt arrives as robots "unknown" with no bot rows, so it can never read as "allowed".
 */
export function liveGtm(deps?: GtmDeps): Pick<DashboardSource, "aiAccess" | "promptResearch" | "pageWatches" | "competitorChanges"> {
  return {
    aiAccess: async () => {
      if (!deps) return empty();
      const r = await agentsGetJson(deps.cfg, deps.session, "/seo/ai-access", AiAccessReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found") return empty();
      const d = r.data;
      return { status: "ok", mode: "live", isSample: false, asOf: d.finishedAt, data: { ...d, bots: d.robots === "unknown" ? [] : d.bots } };
    },
    promptResearch: async (q) => {
      if (!deps) return empty();
      const r = await agentsGetJson(deps.cfg, deps.session, `/seo/prompt-research?days=${q.range}`, PromptResearchReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found" || r.data.ranked.length === 0) return empty();
      return { status: "ok", mode: "live", isSample: false, asOf: nowIso(deps), data: r.data };
    },
    pageWatches: async () => {
      if (!deps) return empty();
      const r = await agentsGetJson(deps.cfg, deps.session, "/page-watches", PageWatchesReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found" || r.data.watches.length === 0) return empty();
      const latest = r.data.watches.map((w) => w.lastCheckedAt).filter((x): x is string => !!x).sort().at(-1);
      return { status: "ok", mode: "live", isSample: false, asOf: latest ?? nowIso(deps), data: r.data };
    },
    // The review route takes 7, 14 or 30 days; the 90-day range reads the longest window it has.
    competitorChanges: async (q) => {
      if (!deps) return empty();
      const r = await agentsGetJson(deps.cfg, deps.session, `/page-watches/changes?days=${Math.min(q.range, 30)}`, CompetitorChangesReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found" || r.data.changes.length === 0) return empty();
      return { status: "ok", mode: "live", isSample: false, asOf: nowIso(deps), data: r.data };
    },
  };
}
