import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import type { ModelFilter, RangeDays } from "@/lib/dashboard/data";
import { createRateLimiter } from "@/server/agents/rate-limit";
import { callSection, loadWith, NotCached, settle, type Section, type SectionParams, type SectionResult } from "./load-core";
import { logDash } from "./log";
import { currentMode, resolveSession, sourceFor } from "./source";

const limiter = createRateLimiter({ max: 120, windowMs: 60_000 });

/**
 * The cached read. Only plain values come in (the session is read outside, never in here; the user id is an argument too, because the live source sends it to the agents server). The tag is the project, so a settings
 * change can expire it with updateTag. A result that is not "ok" throws NotCached so it is never stored.
 */
async function cachedFetch(section: Section, projectId: string, userId: string, range: RangeDays, model: ModelFilter, limit: number) {
  "use cache";
  cacheTag(`dash:${projectId}`);
  cacheLife({ stale: 300, revalidate: 900, expire: 3600 });
  const r = await callSection(sourceFor(process.env, { userId, projectId }), section, projectId, { range, model, limit });
  if (r.status !== "ok") throw new NotCached(r);
  return r;
}

/** What a page calls. Never throws: failures come back as a status for the view to show. */
export function loadSection<S extends Section>(section: S, p: Partial<SectionParams> = {}): Promise<SectionResult<S>> {
  const params: SectionParams = { range: p.range ?? 30, model: p.model ?? "all", limit: p.limit ?? 50 };
  return loadWith(
    {
      mode: currentMode(process.env),
      getSession: () => resolveSession(process.env),
      limiter,
      fetchSection: (s, session, q) => settle(currentMode(process.env), () => cachedFetch(s, session.projectId, session.userId, q.range, q.model, q.limit)) as never,
      log: logDash,
      now: Date.now,
    },
    section,
    params,
  );
}
