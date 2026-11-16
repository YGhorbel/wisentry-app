import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey, type KeyLike } from "jose";
import type { AuthConfig } from "./config";

/** The user id the agents server sees. Cognito's `sub` is a UUID: letters, digits and dashes, 36 characters. */
const USER_ID = /^[A-Za-z0-9_-]{1,64}$/;
export type Verified = { userId: string };
export type KeySource = KeyLike | Uint8Array | JWTVerifyGetKey;

const jwksByIssuer = new Map<string, JWTVerifyGetKey>();
export const jwksFor = (cfg: AuthConfig): JWTVerifyGetKey => {
  let k = jwksByIssuer.get(cfg.issuer);
  if (!k) { k = createRemoteJWKSet(new URL(`${cfg.issuer}/.well-known/jwks.json`), { cooldownDuration: 30_000, timeoutDuration: 5_000 }); jwksByIssuer.set(cfg.issuer, k); }
  return k;
};

/**
 * Checks a Cognito ID token: signature (RS256 only, keys from the pool's own address), issuer, audience (our app client), expiry, and that it is an ID token.
 * Returns the user id or null. The reason is never returned: a caller cannot tell a forged token from an expired one.
 */
export async function verifyIdToken(token: string, cfg: AuthConfig, keys: KeySource = jwksFor(cfg)): Promise<Verified | null> {
  if (!token || token.length > 6000) return null;
  try {
    const { payload } = await jwtVerify(token, keys as JWTVerifyGetKey, { issuer: cfg.issuer, audience: cfg.clientId, algorithms: ["RS256"], clockTolerance: 5 });
    if (payload.token_use !== "id" || typeof payload.sub !== "string" || !USER_ID.test(payload.sub)) return null;
    return { userId: payload.sub };
  } catch { return null; }
}
