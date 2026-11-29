import type { AgentsClientConfig } from "../agents/client";
import { readAuthConfig, siteOrigin } from "./config";
import { FLOW_COOKIE, SESSION_COOKIE, SESSION_MAX_AGE_S, clearCookie, exchangeCode, loginUrl, logoutUrl, newFlow, readCookie, sameText, setCookie } from "./oidc";
import { verifyIdToken, type KeySource } from "./token";

/** The founder's one project in v1: a fixed function of their user id, so signing in again finds the same project. */
export const projectIdFor = (userId: string): string => `proj-${userId}`;
export type AuthDeps = { env: Record<string, string | undefined>; agents: AgentsClientConfig | null; fetchFn?: typeof fetch; keys?: KeySource };

const redirect = (to: string, cookies: string[]) => { const h = new Headers({ location: to, "cache-control": "no-store" }); for (const c of cookies) h.append("set-cookie", c); return new Response(null, { status: 302, headers: h }); };
/** 405 for a logout that is not a POST (D3b); the magic-link handler uses it too. */
export const notAllowed = () => new Response("Method not allowed", { status: 405, headers: { allow: "POST", "cache-control": "no-store" } });
const plain = (status: number) => new Response(status === 404 ? "Not found" : "Sign-in failed. Try again.", { status, headers: { "cache-control": "no-store" } });

/**
 * GET /api/auth/login | callback, POST /api/auth/logout (from our own site; GET is 405, D3b). Anything else is 404.
 * Nothing here puts a token, a code or an address in a log.
 */
export async function handleAuth(request: Request, action: string, d: AuthDeps): Promise<Response> {
  let cfg;
  try { cfg = readAuthConfig(d.env); } catch { return plain(503); }
  if (!cfg) return plain(404);
  const secure = cfg.secureCookies;
  if (action === "logout") {
    if (request.method !== "POST") return notAllowed();
    if (request.headers.get("origin") !== siteOrigin(cfg)) return new Response("Forbidden", { status: 403, headers: { "cache-control": "no-store" } });
    return redirect(logoutUrl(cfg, `${siteOrigin(cfg)}/`), [clearCookie(SESSION_COOKIE, secure), clearCookie(FLOW_COOKIE, secure)]);
  }
  if (request.method !== "GET") return plain(404);
  if (action === "login") {
    const flow = newFlow();
    return redirect(loginUrl(cfg, flow), [setCookie(FLOW_COOKIE, `${flow.state}.${flow.verifier}`, 600, secure)]);
  }
  if (action !== "callback") return plain(404);

  const url = new URL(request.url);
  const code = url.searchParams.get("code"), state = url.searchParams.get("state");
  const [savedState, verifier] = (readCookie(request.headers.get("cookie"), FLOW_COOKIE) ?? "").split(".");
  const fail = () => redirect(`${siteOrigin(cfg)}/?signin=failed`, [clearCookie(FLOW_COOKIE, secure)]);
  if (!code || !state || !savedState || !verifier || !sameText(state, savedState) || code.length > 2000) return fail();
  const tokens = await exchangeCode(cfg, code, verifier, d.fetchFn);
  const who = tokens ? await verifyIdToken(tokens.idToken, cfg, d.keys) : null;
  if (!tokens || !who) return fail();
  // The founder's project exists before the first request that needs it (the agents server creates no project in production).
  if (!d.agents) return plain(503);
  try {
    const res = await (d.fetchFn ?? fetch)(`${d.agents.baseUrl}/projects/ensure`, { method: "POST", signal: AbortSignal.timeout(10_000), headers: { authorization: `Bearer ${d.agents.token}`, "x-wisentry-user": who.userId } });
    if (!res.ok) return plain(502);
  } catch { return plain(502); }
  return redirect(`${siteOrigin(cfg)}/`, [setCookie(SESSION_COOKIE, tokens.idToken, SESSION_MAX_AGE_S, secure), clearCookie(FLOW_COOKIE, secure)]);
}
