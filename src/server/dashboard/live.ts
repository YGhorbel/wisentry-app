import "server-only";
import type { z } from "zod";
import type { AgentsClientConfig } from "@/server/agents/client";
import type { Session } from "@/server/agents/session";
import { sampleSource } from "@/lib/dashboard/source/sample";
import type { DashboardSource, Sourced } from "@/lib/dashboard/source/types";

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

const empty = (reason: "no_brand" | "no_runs"): Sourced<never> => ({ status: "empty", mode: "live", reason });
const asLive = async <T>(p: Promise<Sourced<T>>): Promise<Sourced<T>> => {
  const r = await p;
  return r.status === "ok" ? { ...r, mode: "live" } : r;
};

/**
 * The live source. Until the visibility routes exist (V2), there is no brand and no run data: Mentions, Answers, core and settings
 * say so instead of showing sample numbers. Sources, Searches and SEO stay sample (V3, S1) and are marked as sample.
 */
export function createLiveSource(): DashboardSource {
  return {
    core: async () => empty("no_brand"),
    settings: async () => empty("no_brand"),
    mentions: async () => empty("no_runs"),
    answers: async () => empty("no_runs"),
    sources: (q) => asLive(sampleSource.sources(q)),
    searches: (q) => asLive(sampleSource.searches(q)),
    seo: (q) => asLive(sampleSource.seo(q)),
  };
}
