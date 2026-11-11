import { timingSafeEqual } from "node:crypto";

const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;

function sameToken(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

export function hasValidToken(authorization: string | undefined, internalToken: string): boolean {
  const presented = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  return presented !== "" && sameToken(presented, internalToken);
}

/**
 * The Next gateway sends the user id in `x-wisentry-user`. It is trusted only when the same request
 * carries the internal bearer token, so a caller without the token can never pick its own identity.
 */
export function resolveTrustedUser(
  authorization: string | undefined,
  userHeader: string | undefined,
  internalToken: string,
): string | null {
  const presented = authorization?.startsWith("Bearer ") ? authorization.slice(7) : "";
  if (!presented || !sameToken(presented, internalToken)) return null;
  return userHeader && USER_ID.test(userHeader) ? userHeader : null;
}

/**
 * Project id for onboarding routes. Same rule as the user id: trusted only when the request carries the internal bearer token,
 * and it must look like an id. The gateway sets it from the session; a browser can never choose it.
 */
export function resolveTrustedIdentity(
  authorization: string | undefined,
  userHeader: string | undefined,
  projectHeader: string | undefined,
  internalToken: string,
): { userId: string; projectId: string } | null {
  const userId = resolveTrustedUser(authorization, userHeader, internalToken);
  if (!userId || !projectHeader || !USER_ID.test(projectHeader)) return null;
  return { userId, projectId: projectHeader };
}
