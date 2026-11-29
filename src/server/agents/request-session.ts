import { readAuthConfig, siteOrigin } from "../auth/config";
import { projectIdFor } from "../auth/handlers";
import { readMagicConfig } from "../auth/mode";
import { SESSION_COOKIE, readCookie } from "../auth/oidc";
import { verifySession } from "../auth/session-token";
import { verifyIdToken, type KeySource } from "../auth/token";
import { getSession, type Session } from "./session";

/**
 * The session of one request (brick 8g, D3).
 * - Cognito configured (COGNITO_* set): the session cookie must hold a valid Cognito ID token.
 * - Else magic link configured (development with AUTH_SESSION_SECRET): the session cookie must hold our signed session for an app.users id.
 * - In both, the fixed dev session is NEVER a fallback, so a visitor without a cookie gets nothing, and a request that changes something must also come
 *   from our own site (Origin header), on top of the SameSite cookie.
 * - Neither configured and DEPLOY_ENV=development: the fixed dev session, as before.
 * - Otherwise: no session (null), and the gateways answer 404.
 */
export async function requestSession(request: Request, env: Record<string, string | undefined>, keys?: KeySource): Promise<Session | null> {
  let cfg, magic;
  try { cfg = readAuthConfig(env); magic = cfg ? null : readMagicConfig(env); } catch { return null; }
  if (!cfg && !magic) { try { return getSession(env); } catch { return null; } }
  if (!["GET", "HEAD"].includes(request.method)) {
    const origin = request.headers.get("origin");
    if (!origin || origin !== (cfg ? siteOrigin(cfg) : magic!.siteOrigin)) return null;
  }
  const cookie = readCookie(request.headers.get("cookie"), SESSION_COOKIE) ?? "";
  const who = cfg ? await verifyIdToken(cookie, cfg, keys) : await verifySession(cookie, magic!.secret);
  return who ? { userId: who.userId, projectId: projectIdFor(who.userId) } : null;
}
