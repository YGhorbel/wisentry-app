/**
 * Sign-in settings (brick 8g). All four come from the WisentryAuth stack outputs plus the site address. Unset means sign-in is not configured:
 * development then uses the fixed dev session, and any other environment has no session at all (the agents gateways answer 404).
 */
export type AuthConfig = { issuer: string; clientId: string; domain: string; redirectUri: string; secureCookies: boolean };

export function readAuthConfig(env: Record<string, string | undefined>): AuthConfig | null {
  const issuer = env.COGNITO_ISSUER?.trim().replace(/\/+$/, "");
  const clientId = env.COGNITO_CLIENT_ID?.trim();
  const domain = env.COGNITO_DOMAIN?.trim().replace(/\/+$/, "");
  const redirectUri = env.COGNITO_REDIRECT_URI?.trim();
  if (!issuer || !clientId || !domain || !redirectUri) return null;
  if (!/^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\/[A-Za-z0-9_-]+$/.test(issuer)) throw new Error("COGNITO_ISSUER is not a Cognito issuer address");
  if (!domain.startsWith("https://")) throw new Error("COGNITO_DOMAIN must be https");
  let u: URL;
  try { u = new URL(redirectUri); } catch { throw new Error("COGNITO_REDIRECT_URI is not an address"); }
  if (u.protocol !== "https:" && u.hostname !== "localhost") throw new Error("COGNITO_REDIRECT_URI must be https (localhost excepted)");
  return { issuer, clientId, domain, redirectUri, secureCookies: u.protocol === "https:" };
}
export const siteOrigin = (cfg: AuthConfig): string => new URL(cfg.redirectUri).origin;
