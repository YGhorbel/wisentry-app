import { z } from "zod";
import { readAuthConfig, siteOrigin } from "../auth/config";
import { projectIdFor } from "../auth/handlers";
import { readMagicConfig } from "../auth/mode";
import { SESSION_COOKIE, readCookie } from "../auth/oidc";
import { verifySession } from "../auth/session-token";
import { verifyIdToken, type KeySource } from "../auth/token";
import { readAgentsClientConfig } from "./client";
import { getSession, type Session } from "./session";

const SESSION_CHECK_MS = 5_000;
const SessionAnswer = z.object({ active: z.boolean() });

/**
 * D3b: a magic-link session is a signed cookie that lives 12h, so on its own it outlives the founder's project. On every request we ask the agents
 * server (POST /auth/session, internal token) whether the user and their project still exist. Anything but a clear `active: true` is no session:
 * no agents config, an error, a timeout, a refusal or an odd answer. Logs carry only the status or the error name, never the user id.
 */
async function stillActive(userId: string, env: Record<string, string | undefined>): Promise<boolean> {
  const agents = readAgentsClientConfig(env);
  if (!agents) return false;
  try {
    const res = await fetch(`${agents.baseUrl}/auth/session`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${agents.token}` },
      body: JSON.stringify({ userId }),
      signal: AbortSignal.timeout(SESSION_CHECK_MS),
    });
    if (res.status !== 200) { console.warn(`session check refused: ${res.status}`); return false; }
    const answer = SessionAnswer.safeParse(await res.json().catch(() => null));
    return answer.success && answer.data.active;
  } catch (e) {
    console.warn(`session check failed: ${e instanceof Error ? e.name : "unknown"}`);
    return false;
  }
}

const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
const sameOrigin = (request: Request, ours: string | null): boolean => {
  const origin = request.headers.get("origin");
  return !!ours && !!origin && origin === ours;
};

/**
 * Our own origin under the fixed dev session: AUTH_SITE_URL (compose sets it), else NEXT_PUBLIC_SITE_URL, else the request's own origin when its host
 * is loopback (plain `npm run dev`). A foreign hostname that resolves to this machine (DNS rebinding) is not ours; a site URL that does not parse or is
 * not http(s) is null.
 */
function devOrigin(request: Request, env: Record<string, string | undefined>): string | null {
  const raw = (env.AUTH_SITE_URL ?? env.NEXT_PUBLIC_SITE_URL)?.trim();
  try {
    if (raw) { const site = new URL(raw); return ["http:", "https:"].includes(site.protocol) ? site.origin : null; }
    const own = new URL(request.url);
    return LOOPBACK.has(own.hostname) ? own.origin : null;
  } catch { return null; }
}

/**
 * The session of one request (brick 8g, D3).
 * - Cognito configured (COGNITO_* set): the session cookie must hold a valid Cognito ID token.
 * - Else magic link configured (development with AUTH_SESSION_SECRET): the session cookie must hold our signed session for an app.users id.
 * - In both, the fixed dev session is NEVER a fallback, so a visitor without a cookie gets nothing, and a request that changes something must also come
 *   from our own site (Origin header), on top of the SameSite cookie.
 * - Magic link also asks the agents server that the founder's project still exists (D3b), so deleting it ends the session on the next request.
 * - Neither configured and DEPLOY_ENV=development: the fixed dev session, with the same Origin rule for a request that changes something (devOrigin).
 * - Otherwise: no session (null), and the gateways answer 404.
 */
export async function requestSession(request: Request, env: Record<string, string | undefined>, keys?: KeySource): Promise<Session | null> {
  let cfg, magic;
  try { cfg = readAuthConfig(env); magic = cfg ? null : readMagicConfig(env); } catch { return null; }
  const writes = !["GET", "HEAD"].includes(request.method);
  if (!cfg && !magic) {
    let dev: Session;
    try { dev = getSession(env); } catch { return null; }
    return writes && !sameOrigin(request, devOrigin(request, env)) ? null : dev;
  }
  if (writes && !sameOrigin(request, cfg ? siteOrigin(cfg) : magic!.siteOrigin)) return null;
  const cookie = readCookie(request.headers.get("cookie"), SESSION_COOKIE) ?? "";
  const who = cfg ? await verifyIdToken(cookie, cfg, keys) : await verifySession(cookie, magic!.secret);
  if (!who) return null;
  if (!cfg && !(await stillActive(who.userId, env))) return null;
  return { userId: who.userId, projectId: projectIdFor(who.userId) };
}
