import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { AuthConfig } from "./config";

export const SESSION_COOKIE = "wis_session";
export const FLOW_COOKIE = "wis_oauth";
export const SESSION_MAX_AGE_S = 3600; // an ID token lives one hour; signing in again is one redirect

const b64url = (b: Buffer) => b.toString("base64url");
export const newFlow = () => { const verifier = b64url(randomBytes(48)); return { state: b64url(randomBytes(24)), verifier, challenge: b64url(createHash("sha256").update(verifier).digest()) }; };

export function loginUrl(cfg: AuthConfig, flow: { state: string; challenge: string }): string {
  const u = new URL(`${cfg.domain}/oauth2/authorize`);
  u.search = new URLSearchParams({ response_type: "code", client_id: cfg.clientId, redirect_uri: cfg.redirectUri, scope: "openid email profile", state: flow.state, code_challenge: flow.challenge, code_challenge_method: "S256" }).toString();
  return u.toString();
}
export function logoutUrl(cfg: AuthConfig, returnTo: string): string {
  const u = new URL(`${cfg.domain}/logout`);
  u.search = new URLSearchParams({ client_id: cfg.clientId, logout_uri: returnTo }).toString();
  return u.toString();
}

export async function exchangeCode(cfg: AuthConfig, code: string, verifier: string, fetchFn: typeof fetch = fetch): Promise<{ idToken: string } | null> {
  try {
    const res = await fetchFn(`${cfg.domain}/oauth2/token`, {
      method: "POST", signal: AbortSignal.timeout(10_000), headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "authorization_code", client_id: cfg.clientId, code, redirect_uri: cfg.redirectUri, code_verifier: verifier }).toString(),
    });
    if (!res.ok) return null;
    const j = (await res.json().catch(() => null)) as { id_token?: unknown } | null;
    return typeof j?.id_token === "string" ? { idToken: j.id_token } : null;
  } catch { return null; }
}

export const readCookie = (header: string | null, name: string): string | undefined => {
  for (const part of (header ?? "").split(";")) { const i = part.indexOf("="); if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim(); }
  return undefined;
};
export const setCookie = (name: string, value: string, maxAge: number, secure: boolean): string => `${name}=${value}; Max-Age=${maxAge}; Path=/; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
export const clearCookie = (name: string, secure: boolean): string => setCookie(name, "", 0, secure);
export const sameText = (a: string, b: string): boolean => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
