import { createHash, randomBytes } from "node:crypto";
import { registerApiRoute } from "@mastra/core/server";
import { z } from "zod";
import { hasValidToken } from "../auth";
import { logFailure } from "../brief/log";
import type { ProjectStore } from "../projects/store";
import { SIGNIN_USER_ID, type SigninStore } from "./store";

/** A link works for 15 minutes, once. */
export const LINK_TTL_MS = 15 * 60_000;
/** Open links per email: more is refused until one is spent or expires. */
export const MAX_OPEN_LINKS = 5;

const LinkBody = z.object({ email: z.string().max(254).transform((s) => s.trim().toLowerCase()).pipe(z.email().max(254)) }).strict();
const RedeemBody = z.object({ token: z.string().regex(/^[A-Za-z0-9_-]{43}$/) }).strict();
const SessionBody = z.object({ userId: z.string().regex(SIGNIN_USER_ID) }).strict();
const hashOf = (t: string) => createHash("sha256").update(t).digest("hex");

export type SigninRouteDeps = {
  store: SigninStore; projects: ProjectStore; internalToken: string;
  now?: () => Date;
  /** 32 random bytes, base64url (43 chars). Injectable for tests only. */
  newToken?: () => string;
  newUserId?: () => string;
};

type Ctx = { req: { header(n: string): string | undefined; json(): Promise<unknown> }; json(b: unknown, s?: number): Response };

/**
 * D3 magic-link sign-in, for the Next gateway only (internal bearer token; no user header is needed or read).
 * POST /auth/link {email}: a new one-time token for the gateway to email. Only its sha256 is stored. 429 over the open-link cap.
 * POST /auth/redeem {token}: spends the token, finds or creates the user, spends their other links, and claims their one project `proj-<user id>`.
 * POST /auth/session {userId}: {active} for a signed-in session, asked by the gateway on every request (D3b). Active only while the user row exists
 * and owns `proj-<user id>`, so deleting the project ends every session tied to it on the next request.
 * Logs never hold an email or a token.
 */
export function createSigninRoutes(deps: SigninRouteDeps) {
  const now = () => (deps.now ?? (() => new Date()))();
  const newToken = deps.newToken ?? (() => randomBytes(32).toString("base64url"));
  const newUserId = deps.newUserId ?? (() => `u_${randomBytes(16).toString("base64url")}`);
  const gate = (c: Ctx) => hasValidToken(c.req.header("authorization"), deps.internalToken);
  return [
    registerApiRoute("/auth/link", { method: "POST", handler: async (c) => {
      const ctx = c as unknown as Ctx;
      if (!gate(ctx)) return c.json({ error: "Forbidden" }, 403);
      const body = LinkBody.safeParse(await ctx.req.json().catch(() => null));
      if (!body.success) return c.json({ error: "invalid_request" }, 400);
      const t = now(), token = newToken(), expiresAt = new Date(t.getTime() + LINK_TTL_MS);
      try {
        const ok = await deps.store.addToken({ email: body.data.email, hash: hashOf(token), expiresAt, now: t, maxOpen: MAX_OPEN_LINKS });
        if (!ok) return c.json({ error: "too_many_links" }, 429);
        return c.json({ token, expiresAt: expiresAt.toISOString() });
      } catch (e) { logFailure("signin.link", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/auth/redeem", { method: "POST", handler: async (c) => {
      const ctx = c as unknown as Ctx;
      if (!gate(ctx)) return c.json({ error: "Forbidden" }, 403);
      const body = RedeemBody.safeParse(await ctx.req.json().catch(() => null));
      if (!body.success) return c.json({ error: "invalid_token" }, 400);
      try {
        const t = now();
        const email = await deps.store.spend(hashOf(body.data.token), t);
        if (!email) return c.json({ error: "invalid_token" }, 400);
        await deps.store.spendAll(email, t);
        const userId = await deps.store.userFor(email, newUserId());
        const projectId = `proj-${userId}`;
        if ((await deps.projects.claim(projectId, userId)) !== userId) { logFailure("signin.redeem.claim", new Error("project owned by another user")); return c.json({ error: "Unavailable" }, 503); }
        return c.json({ userId, projectId });
      } catch (e) { logFailure("signin.redeem", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
    registerApiRoute("/auth/session", { method: "POST", handler: async (c) => {
      const ctx = c as unknown as Ctx;
      if (!gate(ctx)) return c.json({ error: "Forbidden" }, 403);
      const body = SessionBody.safeParse(await ctx.req.json().catch(() => null));
      if (!body.success) return c.json({ error: "invalid_request" }, 400);
      const { userId } = body.data;
      try {
        const active = (await deps.store.hasUser(userId)) && (await deps.projects.owner(`proj-${userId}`)) === userId;
        return c.json({ active });
      } catch (e) { logFailure("signin.session", e); return c.json({ error: "Unavailable" }, 503); }
    } }),
  ];
}
