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
