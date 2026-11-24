import { registerApiRoute } from "@mastra/core/server";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { FINGERPRINT, runQuote } from "./quote";
import { planRun, runVisibility, type VisRunDeps } from "./run";

/**
 * POST /visibility/run: for development and internal tests only (the server leaves it out in production).
 * Without ?confirm=1 it only returns the worst-case quote, with its fingerprint. A confirm is `?confirm=1&quote=<fingerprint>`: the route plans
 * again and answers 409 `quote_changed`, starting nothing, when the fresh plan's fingerprint differs (the engines or the cost changed after
 * the quote); the run itself checks the fingerprint once more under its lease. Otherwise the run starts in the background and the call
 * returns at once; the result is in the run record and the dashboard. Nothing here ever returns prompt or answer text.
 */
export type RunRouteDeps = { run: VisRunDeps; internalToken: string; start?: (job: () => Promise<unknown>) => void };

export function createVisibilityRunRoute(deps: RunRouteDeps) {
  const hits = new Map<string, number[]>();
  const allowed = (p: string): boolean => {
    const t = deps.run.clock().getTime();
    const recent = (hits.get(p) ?? []).filter((x) => t - x < 60_000);
    if (recent.length >= 5) { hits.set(p, recent); return false; }
    hits.set(p, [...recent, t]);
    return true;
  };
  const start = deps.start ?? ((job) => { void job().catch((e) => logFailure("visibility.run", e)); });
  return registerApiRoute("/visibility/run", {
    method: "POST",
    handler: async (c) => {
      const id = resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
      if (!id) return c.json({ error: "Forbidden" }, 403);
      if (!allowed(id.projectId)) return c.json({ error: "Too many requests" }, 429);
      try {
        const plan = await planRun(deps.run, id.projectId);
        const quote = runQuote(plan, deps.run.runType);
        if (plan.refusal) return c.json({ error: plan.refusal, quote }, 409);
        const params = new URL(c.req.raw.url).searchParams;
        if (params.get("confirm") !== "1") return c.json({ started: false, quote });
        const bound = params.get("quote") ?? "";
        if (!FINGERPRINT.test(bound)) return c.json({ error: "invalid_request" }, 400);
        if (bound !== quote.fingerprint) return c.json({ error: "quote_changed", quote }, 409);
        start(() => runVisibility(deps.run, { projectId: id.projectId, trigger: "manual", quoteFingerprint: bound }));
        return c.json({ started: true, quote }, 202);
      } catch (e) {
        logFailure("visibility.run.plan", e);
        return c.json({ error: "Unavailable" }, 503);
      }
    },
  });
}
