import { readAuthConfig, siteOrigin } from "../auth/config";
import { projectIdFor } from "../auth/handlers";
import { SESSION_COOKIE, readCookie } from "../auth/oidc";
import { verifyIdToken, type KeySource } from "../auth/token";
import { getSession, type Session } from "./session";

/**
 * The session of one request (brick 8g).
 * - Sign-in configured (COGNITO_* set): the session cookie must hold a valid Cognito ID token. The fixed dev session is NEVER a fallback, so a visitor
 *   without a cookie gets nothing. A request that changes something must also come from our own site (Origin header), on top of the SameSite cookie.
 * - Not configured and DEPLOY_ENV=development: the fixed dev session, as before.
 * - Otherwise: no session (null), and the gateways answer 404.
 */
export async function requestSession(request: Request, env: Record<string, string | undefined>, keys?: KeySource): Promise<Session | null> {
  let cfg;
  try { cfg = readAuthConfig(env); } catch { return null; }
  if (!cfg) { try { return getSession(env); } catch { return null; } }
  if (!["GET", "HEAD"].includes(request.method)) {
    const origin = request.headers.get("origin");
    if (!origin || origin !== siteOrigin(cfg)) return null;
  }
  const who = await verifyIdToken(readCookie(request.headers.get("cookie"), SESSION_COOKIE) ?? "", cfg, keys);
  return who ? { userId: who.userId, projectId: projectIdFor(who.userId) } : null;
}
