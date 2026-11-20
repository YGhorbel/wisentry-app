import { randomUUID } from "node:crypto";
import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import type { Leases } from "../lease";
import type { MatchRunResult } from "./match-run";
import type { CandidatesResult } from "./prompt-candidates";

/** One lease for both runners: they read and write the same pull's rows and prompts, so they never overlap for a project. */
export const SEO_PROMPT_LEASE = "seoPromptRun";
const LEASE_TTL_MS = 5 * 60_000;

type RunInput = { projectId: string; days?: number };
export type RunnerDeps = {
  match: (i: RunInput) => Promise<MatchRunResult>;
  candidates: (i: RunInput) => Promise<CandidatesResult>;
  leases: Leases;
};

const Body = z.object({ days: z.number().int().min(1).max(480).optional() }).strict();

/**
 * POST /seo/gsc/match {days?} runs the A6 match on the caller's newest stored pull; POST /seo/prompt-candidates {days?} runs A13 on it.
 * The project is the caller's own (never from the body); the body is strict, and none at all means {}. No Google call, no model.
 * Both write, so they hold a per-project lease: busy is 409. Candidates are saved disabled and nothing is enabled. The runners are
 * idempotent, so a run after the PROMPT_CANDIDATES_AUTO refresh creates nothing twice. The reply is the runner's result as is.
 */
export function createRunnerRoutes(deps: RunnerDeps, internalToken: string) {
  const route = (path: string, tag: string, run: (i: RunInput) => Promise<unknown>) => registerApiRoute(path, { method: "POST", handler: async (c) => {
    const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), internalToken);
    if (!id) return c.json({ error: "Forbidden" }, 403);
    const body = Body.safeParse(await c.req.json().catch(() => ({})) ?? {});
    if (!body.success) return c.json({ error: "invalid_request" }, 400);
    const holder = `${tag}_${randomUUID()}`;
    try {
      if (!(await deps.leases.acquire(id.projectId, SEO_PROMPT_LEASE, holder, LEASE_TTL_MS))) return c.json({ status: "busy" }, 409);
    } catch (e) { logFailure(`${tag}.lease`, e); return c.json({ error: "Unavailable" }, 503); }
    try {
      return c.json(await run({ projectId: id.projectId, days: body.data.days }));
    } catch (e) { logFailure(tag, e); return c.json({ error: "Unavailable" }, 503); }
    finally { await deps.leases.release(id.projectId, SEO_PROMPT_LEASE, holder).catch(() => undefined); }
  } });
  return [route("/seo/gsc/match", "seo.gsc.match", deps.match), route("/seo/prompt-candidates", "seo.prompt-candidates", deps.candidates)];
}
