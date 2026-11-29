import { SignJWT, jwtVerify } from "jose";

/** The magic-link session (D3): an HS256 JWT in the HttpOnly session cookie, 12 hours, holding only the user id the agents server gave us. */
export const MAGIC_SESSION_MAX_AGE_S = 12 * 3600;
const ISS = "wisentry-web", AUD = "wisentry-founder";
/** Same shape as the agents server's app.users id. */
export const MAGIC_USER_ID = /^u_[A-Za-z0-9_-]{22}$/;
const key = (secret: string) => new TextEncoder().encode(secret);

export async function signSession(userId: string, secret: string, now = new Date()): Promise<string> {
  if (!MAGIC_USER_ID.test(userId)) throw new Error("not a user id");
  const iat = Math.floor(now.getTime() / 1000);
  return new SignJWT({}).setProtectedHeader({ alg: "HS256", typ: "JWT" }).setSubject(userId).setIssuer(ISS).setAudience(AUD)
    .setIssuedAt(iat).setExpirationTime(iat + MAGIC_SESSION_MAX_AGE_S).sign(key(secret));
}

/** The user id, or null for anything forged, expired, the wrong algorithm or shape. The reason is never returned. */
export async function verifySession(token: string, secret: string, now = new Date()): Promise<{ userId: string } | null> {
  if (!token || token.length > 1000) return null;
  try {
    const { payload } = await jwtVerify(token, key(secret), { issuer: ISS, audience: AUD, algorithms: ["HS256"], currentDate: now, maxTokenAge: MAGIC_SESSION_MAX_AGE_S, clockTolerance: 5 });
    return typeof payload.sub === "string" && MAGIC_USER_ID.test(payload.sub) ? { userId: payload.sub } : null;
  } catch { return null; }
}
