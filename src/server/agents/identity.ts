import { requestSession } from "./request-session";
import type { Session } from "./session";

/** Who acts on a request, or null when nobody may. */
export type IdentityFn = (request: Request, env: Record<string, string | undefined>) => Promise<Session | null>;

/**
 * The one place the inbox gateway learns who is answering (queue 6 item 2). Today that is the request session: the fixed dev session
 * in development, nobody elsewhere (and the Cognito cookie once sign-in is configured). Real sign-in (D3) swaps this function only.
 * Whatever it returns is sent upstream as `x-wisentry-user` and written to the inbox item as `decided_by`; the browser never sets it.
 */
export const currentIdentity: IdentityFn = (request, env) => requestSession(request, env);
