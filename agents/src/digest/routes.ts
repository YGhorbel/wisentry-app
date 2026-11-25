import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { resolveTrustedIdentity } from "../auth";
import { logFailure } from "../brief/log";
import { buildDigest, type DigestDeps } from "./service";

/** No field is accepted: the recipient and the project come from the trusted identity only, never from a body. */
const EmptyBody = z.object({}).strict();

type Ctx = { req: { header(n: string): string | undefined; json(): Promise<unknown> }; json(b: unknown, s?: number): Response };

/**
 * A8, for the Next gateway only (internal bearer token and the session's identity headers; the access middleware has matched the owner).
 * POST /digest/build {}: the digest for the caller's own project, or why there is none (empty, opted_out, no_account). It builds the mail
 * and never sends it: the gateway's one sender does. POST /digest/opt-out {}: no more digests for this project.
 * Logs carry the step and the error class only, never an email or idea text.
 */
export function createDigestRoutes(deps: DigestDeps & { internalToken: string }) {
  const identity = (c: Ctx) => resolveTrustedIdentity(c.req.header("authorization"), c.req.header("x-wisentry-user"), c.req.header("x-wisentry-project"), deps.internalToken);
  const body = async (c: Ctx) => EmptyBody.safeParse(await c.req.json().catch(() => ({}))).success;
  return [
    registerApiRoute("/digest/build", { method: "POST", handler: async (c) => {
      const ctx = c as unknown as Ctx;
      const id = identity(ctx); if (!id) return c.json({ error: "Forbidden" }, 403);
      if (!(await body(ctx))) return c.json({ error: "invalid_request" }, 400);
      try { return c.json(await buildDigest(deps, id)); }
      catch (e) { logFailure("digest.build", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/digest/opt-out", { method: "POST", handler: async (c) => {
      const ctx = c as unknown as Ctx;
      const id = identity(ctx); if (!id) return c.json({ error: "Forbidden" }, 403);
      if (!(await body(ctx))) return c.json({ error: "invalid_request" }, 400);
      try { await deps.prefs.setOptOut(id.projectId, (deps.now ?? (() => new Date()))()); return c.json({ optedOut: true }); }
      catch (e) { logFailure("digest.opt-out", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
}
