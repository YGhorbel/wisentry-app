import { requestSession } from "../agents/request-session";
import type { Session } from "../agents/session";
import { signInConfigured } from "./mode";

/**
 * The signed-in founder of one request, for gateways and route handlers (D3). Same rules as `requestSession`: Cognito or magic-link cookie when
 * sign-in is configured, the fixed dev session only in development without sign-in, otherwise null. `projectId` is the founder's one project.
 */
export const getCurrentUser = (request: Request, env: Record<string, string | undefined> = process.env): Promise<Session | null> =>
  requestSession(request, env);

/** The answer for a request with no session: 401 once a sign-in guards the app, else the old 404 (the gateways stay hidden). */
export function unauthenticated(env: Record<string, string | undefined>): Response {
  const headers = { "cache-control": "no-store" };
  return signInConfigured(env) ? Response.json({ error: "Sign in required" }, { status: 401, headers }) : Response.json({ error: "Not available" }, { status: 404, headers });
}
