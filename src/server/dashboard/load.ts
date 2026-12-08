import "server-only";
import { cacheLife, cacheTag } from "next/cache";
import type { ModelFilter, RangeDays } from "@/lib/dashboard/data";
import { createRateLimiter } from "@/server/agents/rate-limit";
import { cacheLifeFor, callSection, loadWith, settle, type Section, type SectionParams, type SectionResult } from "./load-core";
import { logDash } from "./log";
import { pageRequest } from "./page-request";
import { currentMode, resolveSession, sourceFor } from "./source";

const limiter = createRateLimiter({ max: 120, windowMs: 60_000 });

/**
 * The cached read. Only plain values come in (the session is read outside, never in here; the user id is an argument too, because the live source sends it to the agents server). The tag is the project, so a settings
 * change can expire it with updateTag. A result that is not "ok" gets a zero lifetime (cacheLifeFor), so it is never stored and keeps its real status.
 */
async function cachedFetch(section: Section, projectId: string, userId: string, range: RangeDays, model: ModelFilter, limit: number) {
  "use cache";
  cacheTag(`dash:${projectId}`);
  const r = await callSection(sourceFor(process.env, { userId, projectId }), section, projectId, { range, model, limit });
  cacheLife(cacheLifeFor(r));
  return r;
}

/** What a page calls. Never throws: failures come back as a status for the view to show. */
export function loadSection<S extends Section>(section: S, p: Partial<SectionParams> = {}): Promise<SectionResult<S>> {
  const params: SectionParams = { range: p.range ?? 30, model: p.model ?? "all", limit: p.limit ?? 50 };
  return loadWith(
    {
      mode: currentMode(process.env),
      getSession: async () => resolveSession(process.env, await pageRequest()),
      limiter,
      fetchSection: (s, session, q) => settle(currentMode(process.env), () => cachedFetch(s, session.projectId, session.userId, q.range, q.model, q.limit)) as never,
      log: logDash,
      now: Date.now,
    },
    section,
    params,
  );
}
