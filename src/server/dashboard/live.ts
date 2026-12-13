import "server-only";
import type { z } from "zod";
import type { AgentsClientConfig } from "@/server/agents/client";
import type { Session } from "@/server/agents/session";
import { BRAND, MODELS, type ModelFilter, type ModelId, type PromptRow, type RangeDays } from "@/lib/dashboard/data";
import { ZERO_TOTALS, buildWonLost, isWonLostModel, type WonLostView } from "@/lib/dashboard/won-lost";
import type { CoreView, DashboardSource, SettingsView, Sourced } from "@/lib/dashboard/source/types";
import { buildMentions, buildSearches, buildSources } from "@/lib/dashboard/source/compute";
import { buildSeo, seoAsOf } from "@/lib/dashboard/source/seo-compute";
import { liveGtm } from "./live-gtm";
import { liveMonitor } from "./live-monitor";
import { SeoReply } from "./seo-schema";
import { AnswersReply, CitationsReply, GapsReply, RollupsReply, SearchesReply, SettingsReply, WonLostReply } from "./visibility-schema";

export type AgentsGet<T> =
  | { kind: "ok"; data: T }
  | { kind: "not_found" }
  | { kind: "error"; code: "unavailable" | "rate_limited" | "bad_data" };

/**
 * One GET to the agents server. Fresh headers only: identity is set here from the session, never from the browser.
 * Replies are validated; a timeout, 5xx or refused connection is "unavailable", a wrong shape is "bad_data".
 */
export async function agentsGetJson<S extends z.ZodType>(
  cfg: AgentsClientConfig,
  session: Session,
  path: string,
  schema: S,
  fetchFn: typeof fetch = fetch,
): Promise<AgentsGet<z.infer<S>>> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    const res = await fetchFn(`${cfg.baseUrl}${path}`, {
      method: "GET",
      headers: { authorization: `Bearer ${cfg.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId },
      signal: ctrl.signal,
      cache: "no-store",
    });
    if (res.status === 404) return { kind: "not_found" };
    if (res.status === 429) return { kind: "error", code: "rate_limited" };
    if (!res.ok) return { kind: "error", code: "unavailable" };
    const body: unknown = await res.json().catch(() => undefined);
    const parsed = schema.safeParse(body);
    return parsed.success ? { kind: "ok", data: parsed.data } : { kind: "error", code: "bad_data" };
  } catch {
    return { kind: "error", code: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

/** A write to the agents server (POST, PATCH, DELETE). Same identity rules as the GET; the reply is validated by the caller's schema. */
export async function agentsSendJson<S extends z.ZodType>(
  cfg: AgentsClientConfig,
  session: Session,
  method: "POST" | "PATCH" | "DELETE",
  path: string,
  body: unknown,
  schema: S,
  fetchFn: typeof fetch = fetch,
): Promise<AgentsGet<z.infer<S>> | { kind: "rejected"; status: number; error: string }> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), cfg.timeoutMs);
  try {
    const res = await fetchFn(`${cfg.baseUrl}${path}`, {
      method,
      headers: { authorization: `Bearer ${cfg.token}`, "x-wisentry-user": session.userId, "x-wisentry-project": session.projectId, ...(body === undefined ? {} : { "content-type": "application/json" }) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: ctrl.signal,
      cache: "no-store",
    });
    if (res.status === 429) return { kind: "error", code: "rate_limited" };
    const json: unknown = await res.json().catch(() => undefined);
    if (res.status >= 400 && res.status < 500) return { kind: "rejected", status: res.status, error: typeof (json as { error?: unknown })?.error === "string" ? String((json as { error: string }).error).slice(0, 60) : "rejected" };
    if (!res.ok) return { kind: "error", code: "unavailable" };
    const parsed = schema.safeParse(json);
    return parsed.success ? { kind: "ok", data: parsed.data } : { kind: "error", code: "bad_data" };
  } catch {
    return { kind: "error", code: "unavailable" };
  } finally {
    clearTimeout(timer);
  }
}

const empty = (reason: "no_brand" | "no_runs" | "no_data"): Sourced<never> => ({ status: "empty", mode: "live", reason });

type LiveDeps = { cfg: AgentsClientConfig; session: Session; fetchFn?: typeof fetch; now?: () => Date };

const DAY_MS = 86_400_000;
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

const zeroByModel = Object.fromEntries(MODELS.map((m) => [m.id, 0])) as Record<ModelId, number>;

/** The live settings page and core view from GET /visibility/settings. Prompt metrics are not meaningful here (the list shows text, tags and the switch); V2-d fills them from rollups. */
async function liveSettings(d: LiveDeps): Promise<Sourced<SettingsView>> {
  const r = await agentsGetJson(d.cfg, d.session, "/visibility/settings", SettingsReply, d.fetchFn);
  if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
  if (r.kind === "not_found") return empty("no_brand");
  const brand = r.data.entities.find((e) => e.kind === "brand");
  if (!brand) return empty("no_brand");
  const domain = brand.domains[0] ?? brand.entityKey;
  const core: CoreView = {
    brand: { ...BRAND, name: brand.name, domain, website: `https://${domain}`, description: "", org: "", lastUpdatedAt: new Date().toISOString() },
    models: MODELS.map((m) => ({ id: m.id, label: m.label })),
    competitors: r.data.entities.filter((e) => e.kind === "competitor" && e.enabled).map((e) => ({ id: e.id, name: e.name, domain: e.domains[0] ?? "" })),
  };
  const prompts: PromptRow[] = r.data.prompts.map((p) => ({ id: p.id, text: p.text, tags: p.tags, enabled: p.enabled, visibility: 0, mentions: 0, sentiment: 0, position: 0, series: [], byModel: { ...zeroByModel } }));
  return { status: "ok", mode: "live", isSample: false, asOf: core.brand.lastUpdatedAt, data: { ...core, prompts, tags: [...new Set(r.data.prompts.flatMap((p) => p.tags))], crawlPageCap: r.data.settings.crawlPageCap ?? null } };
}

/**
 * Won and lost per question (#177) for the Mentions view. Gemini is never asked for; a failed or odd reply leaves the field out
 * (the rest of Mentions still shows), so the widget says it is unavailable instead of showing stale or sample rows.
 */
async function liveWonLost(d: LiveDeps, range: RangeDays, model: ModelFilter): Promise<WonLostView | undefined> {
  if (model !== "all" && !isWonLostModel(model)) return buildWonLost({ rows: [], totals: { ...ZERO_TOTALS } }, model);
  const params = new URLSearchParams({ range: String(range) });
  if (model !== "all") params.set("engine", model);
  const r = await agentsGetJson(d.cfg, d.session, `/visibility/won-lost?${params}`, WonLostReply, d.fetchFn);
  return r.kind === "ok" ? buildWonLost(r.data, model) : undefined;
}

/**
 * The live source. Core and settings come from the agents server; Mentions and Answers say "no runs" until the run engine exists (V2-c, V2-d)
 * instead of showing sample numbers. Sources and Searches come from the citation, gap and fan-out counts (V3); SEO comes from the Search Console pull and the latest crawl (S1); parts with no source yet stay empty.
 * Without connection details (tests, or not configured) core and settings are empty.
 */
export function createLiveSource(deps?: LiveDeps): DashboardSource {
  return {
    core: async () => {
      if (!deps) return empty("no_brand");
      const s = await liveSettings(deps);
      return s.status === "ok" ? { ...s, data: { brand: s.data.brand, models: s.data.models, competitors: s.data.competitors } } : s;
    },
    settings: async () => (deps ? liveSettings(deps) : empty("no_brand")),
    mentions: async (q) => {
      if (!deps) return empty("no_runs");
      // Six extra days so the first point of the range has its full trailing window.
      const fromDay = dayOf((deps.now ?? (() => new Date()))().getTime() - (q.range + 6) * DAY_MS);
      const [r, wl] = await Promise.all([
        agentsGetJson(deps.cfg, deps.session, `/visibility/rollups?fromDay=${fromDay}`, RollupsReply, deps.fetchFn),
        liveWonLost(deps, q.range, q.model),
      ]);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found") return empty("no_runs");
      const built = buildMentions(r.data, q.range, q.model);
      if (built.status === "empty") return empty(built.reason);
      return { status: "ok", mode: "live", isSample: false, asOf: built.data.snapshot.lastUpdatedAt, data: wl ? { ...built.data, wonLost: wl } : built.data };
    },
    answers: async (q) => {
      if (!deps) return empty("no_runs");
      const fromDay = dayOf((deps.now ?? (() => new Date()))().getTime() - q.range * DAY_MS);
      const params = new URLSearchParams({ fromDay, limit: String(Math.min(200, Math.max(1, q.limit))) });
      if (q.model !== "all") params.set("engine", q.model);
      const r = await agentsGetJson(deps.cfg, deps.session, `/visibility/answers?${params}`, AnswersReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found" || r.data.answers.length === 0) return empty("no_runs");
      // Only answers that name the brand carry a sentiment; the Answers views show those.
      const known = new Set<string>(MODELS.map((m) => m.id));
      const answers = r.data.answers.flatMap((a) =>
        known.has(a.engineId) && (a.brandVerdict === "positive" || a.brandVerdict === "neutral" || a.brandVerdict === "negative" || a.brandVerdict === "mixed")
          ? [{ id: a.id, promptId: a.promptId, prompt: a.promptText, model: a.engineId as ModelId, sentiment: a.brandVerdict, when: a.askedAt, text: a.text, citations: a.citations, ...(a.modelVersion ? { modelVersion: a.modelVersion } : {}) }]
          : [],
      );
      return { status: "ok", mode: "live", isSample: false, asOf: answers[0]?.when ?? (deps.now ?? (() => new Date()))().toISOString(), data: { answers } };
    },
    sources: async (q) => {
      if (!deps) return empty("no_runs");
      const params = new URLSearchParams({ range: String(q.range), ...(q.model !== "all" ? { engine: q.model } : {}) });
      const [c, g] = await Promise.all([
        agentsGetJson(deps.cfg, deps.session, `/visibility/citations?${params}`, CitationsReply, deps.fetchFn),
        agentsGetJson(deps.cfg, deps.session, `/visibility/gaps?${params}`, GapsReply, deps.fetchFn),
      ]);
      // Either call failing is an error, not a half-filled view: nothing here is sample data dressed as live.
      if (c.kind === "error") return { status: "error", mode: "live", code: c.code };
      if (g.kind === "error") return { status: "error", mode: "live", code: g.code };
      if (c.kind === "not_found" || g.kind === "not_found" || c.data.answers === 0) return empty("no_runs");
      return { status: "ok", mode: "live", isSample: false, asOf: c.data.lastRunAt ?? (deps.now ?? (() => new Date()))().toISOString(), data: buildSources(c.data, g.data) };
    },
    searches: async (q) => {
      if (!deps) return empty("no_runs");
      const params = new URLSearchParams({ range: String(q.range), ...(q.model !== "all" ? { engine: q.model } : {}) });
      const r = await agentsGetJson(deps.cfg, deps.session, `/visibility/searches?${params}`, SearchesReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found" || r.data.stats.totalRuns === 0) return empty("no_runs");
      return { status: "ok", mode: "live", isSample: false, asOf: r.data.lastRunAt ?? (deps.now ?? (() => new Date()))().toISOString(), data: buildSearches(r.data) };
    },
    seo: async (q) => {
      if (!deps) return empty("no_data");
      const r = await agentsGetJson(deps.cfg, deps.session, `/seo/view?range=${q.range}`, SeoReply, deps.fetchFn);
      if (r.kind === "error") return { status: "error", mode: "live", code: r.code };
      if (r.kind === "not_found" || (!r.data.gsc && !r.data.crawl)) return empty("no_data");
      return { status: "ok", mode: "live", isSample: false, asOf: seoAsOf(r.data), data: buildSeo(r.data) };
    },
    ...liveGtm(deps),
    ...liveMonitor(deps),
  };
}
