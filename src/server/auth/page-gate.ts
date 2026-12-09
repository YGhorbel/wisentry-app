import { requestSession } from "../agents/request-session";
import { safeNext } from "./magic";
import { authMode, readMagicConfig } from "./mode";

const PROTECTED = /^\/(studio(\/.*)?|onboarding\/?)$/;
const DASHBOARD = /^\/dashboard(\/.*)?$/;
/** The board is gated only when it reads live data (A2); the sample board stays public (noindex, robots disallow). */
const isProtected = (path: string, env: Record<string, string | undefined>) =>
  PROTECTED.test(path) || (DASHBOARD.test(path) && env.DASHBOARD_SOURCE?.trim() === "live");
const noStore = { "cache-control": "no-store" };
const redirect = (to: string) => new Response(null, { status: 307, headers: { location: to, ...noStore } });

/**
 * What `src/proxy.ts` does with a page request (D3). Returns a Response to send instead of the page, or null to let the page render.
 * - Sign-in configured (Cognito or magic link): Studio, onboarding and the live board need a session; without one the founder is sent to sign in.
 * - /signin exists only under magic-link sign-in (404 otherwise); a founder who is already signed in goes on to Studio.
 * - No sign-in configured: nothing changes (the dev session in development; the pages' own gates elsewhere).
 * The gateways check the session again on every call, so this is the redirect, not the only lock.
 */
export async function pageGate(request: Request, env: Record<string, string | undefined>): Promise<Response | null> {
  const url = new URL(request.url);
  const path = url.pathname, mode = authMode(env);
  if (path === "/signin" || path.startsWith("/signin/")) {
    if (mode !== "magic") return new Response("Not found", { status: 404, headers: noStore });
    if (path === "/signin" && (await requestSession(request, env))) return redirect(`${readMagicConfig(env)!.siteOrigin}${safeNext(url.searchParams.get("next"))}`);
    return null;
  }
  if (!isProtected(path, env) || (mode !== "magic" && mode !== "cognito")) return null;
  if (await requestSession(request, env)) return null;
  if (mode === "cognito") return redirect(new URL("/api/auth/login", url).toString());
  return redirect(`${readMagicConfig(env)!.siteOrigin}/signin?${new URLSearchParams({ next: safeNext(path) }).toString()}`);
}
