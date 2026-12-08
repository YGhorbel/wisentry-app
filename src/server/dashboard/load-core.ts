import type { Session } from "@/server/agents/session";
import type { RateLimiter } from "@/server/agents/rate-limit";
import type { ModelFilter, RangeDays } from "@/lib/dashboard/data";
import type { AiAccessView, AnswersView, CompetitorChangesView, CoreView, ListenerMentionsView, MonitorAlertsView, PageWatchView, PromptResearchView, DashboardSource, MentionsView, SearchesView, SeoView, SettingsView, SourceMode, SourcesView, Sourced } from "@/lib/dashboard/source/types";
import type { DashLogFields } from "./log";

export interface SectionData { core: CoreView; mentions: MentionsView; answers: AnswersView; sources: SourcesView; searches: SearchesView; seo: SeoView; settings: SettingsView; aiAccess: AiAccessView; promptResearch: PromptResearchView; pageWatches: PageWatchView; competitorChanges: CompetitorChangesView; monitorAlerts: MonitorAlertsView; listenerMentions: ListenerMentionsView }
export type Section = keyof SectionData;
export type SectionParams = { range: RangeDays; model: ModelFilter; limit: number };
export type SectionResult<S extends Section> = Sourced<SectionData[S]>;

/** Calls one section on a source. Shared by the cached path and the tests. */
export function callSection<S extends Section>(source: DashboardSource, section: S, projectId: string, p: SectionParams): Promise<SectionResult<S>> {
  const q = { projectId, range: p.range, model: p.model };
  const r: Promise<Sourced<unknown>> =
    section === "core" ? source.core(projectId)
    : section === "settings" ? source.settings(projectId)
    : section === "mentions" ? source.mentions(q)
    : section === "answers" ? source.answers({ ...q, limit: p.limit })
    : section === "sources" ? source.sources(q)
    : section === "searches" ? source.searches(q)
    : section === "aiAccess" ? source.aiAccess(q)
    : section === "promptResearch" ? source.promptResearch(q)
    : section === "pageWatches" ? source.pageWatches(q)
    : section === "competitorChanges" ? source.competitorChanges(q)
    : section === "monitorAlerts" ? source.monitorAlerts(q)
    : section === "listenerMentions" ? source.listenerMentions(q)
    : source.seo(q);
  return r as Promise<SectionResult<S>>;
}

/** Thrown inside a cache scope so a non-ok result is never stored (a short outage must not stick for minutes). */
export class NotCached extends Error {
  constructor(readonly result: Sourced<unknown>) { super("not cached"); }
}

/**
 * How long the cached read may live. Only an "ok" result is stored. Anything else (empty, error) gets a zero lifetime and is returned as a normal value:
 * throwing it out of the "use cache" scope loses the NotCached class on the way, so the page saw "unavailable" instead of the real empty state.
 */
export function cacheLifeFor(r: Sourced<unknown>): { stale: number; revalidate: number; expire: number } {
  return r.status === "ok" ? { stale: 300, revalidate: 900, expire: 3600 } : { stale: 0, revalidate: 0, expire: 1 };
}

export async function settle<T>(mode: SourceMode, fn: () => Promise<Sourced<T>>): Promise<Sourced<T>> {
  try { return await fn(); } catch (e) {
    if (e instanceof NotCached) return e.result as Sourced<T>;
    return { status: "error", mode, code: "unavailable" };
  }
}

export type LoadDeps = {
  mode: SourceMode;
  getSession(): Session | Promise<Session>;
  limiter: RateLimiter;
  fetchSection<S extends Section>(section: S, session: Session, p: SectionParams): Promise<SectionResult<S>>;
  log(event: "dash_load", f: DashLogFields): void;
  now(): number;
};

/** Session, then rate limit, then the (cached) fetch, then one log line. Runs outside any cache scope. */
export async function loadWith<S extends Section>(deps: LoadDeps, section: S, p: SectionParams): Promise<SectionResult<S>> {
  const t0 = deps.now();
  let session: Session;
  try { session = await deps.getSession(); } catch {
    deps.log("dash_load", { projectId: "none", section, status: "error", ms: deps.now() - t0, code: "no_session" });
    return { status: "error", mode: deps.mode, code: "unavailable" };
  }
  if (!deps.limiter.hit(session.userId)) {
    deps.log("dash_load", { projectId: session.projectId, section, status: "error", ms: deps.now() - t0, code: "rate_limited" });
    return { status: "error", mode: deps.mode, code: "rate_limited" };
  }
  let result: SectionResult<S>;
  try { result = await deps.fetchSection(section, session, p); } catch {
    result = { status: "error", mode: deps.mode, code: "unavailable" };
  }
  deps.log("dash_load", { projectId: session.projectId, section, status: result.status, ms: deps.now() - t0, ...(result.status === "error" ? { code: result.code } : {}) });
  return result;
}
