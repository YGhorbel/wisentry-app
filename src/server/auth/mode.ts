import { readAuthConfig } from "./config";

/**
 * Magic-link sign-in settings (D3, dev and docker compose only). Production keeps its own config: Cognito when COGNITO_* is set, otherwise no session.
 * Configured when AUTH_SESSION_SECRET is set in a development environment. Unset keeps the fixed dev session, as before.
 */
export type MagicConfig = { secret: string; siteOrigin: string; secureCookies: boolean; mailpitUrl: string | null; from: string };

export const isDevEnv = (env: Record<string, string | undefined>): boolean =>
  env.DEPLOY_ENV === "development" || (!env.DEPLOY_ENV && env.NODE_ENV === "development");

export function readMagicConfig(env: Record<string, string | undefined>): MagicConfig | null {
  const secret = env.AUTH_SESSION_SECRET?.trim();
  if (!secret || !isDevEnv(env)) return null;
  if (secret.length < 32) throw new Error("AUTH_SESSION_SECRET must be at least 32 characters");
  const raw = (env.AUTH_SITE_URL ?? env.NEXT_PUBLIC_SITE_URL)?.trim().replace(/\/+$/, "");
  if (!raw) throw new Error("AUTH_SITE_URL is required for magic-link sign-in");
  let site: URL;
  try { site = new URL(raw); } catch { throw new Error("AUTH_SITE_URL is not an address"); }
  const local = site.protocol === "http:" && ["localhost", "127.0.0.1"].includes(site.hostname);
  if (site.protocol !== "https:" && !local) throw new Error("AUTH_SITE_URL must be https (localhost excepted)");
  const mailpit = env.MAILPIT_URL?.trim().replace(/\/+$/, "");
  if (mailpit && !/^https?:\/\/[^\s/]+$/.test(mailpit)) throw new Error("MAILPIT_URL must be an http(s) origin");
  const from = env.AUTH_MAIL_FROM?.trim() || "Wisentry <signin@wisentry.local>";
  return { secret, siteOrigin: site.origin, secureCookies: site.protocol === "https:", mailpitUrl: mailpit || null, from };
}

export type AuthMode = "cognito" | "magic" | "dev" | "none";

/**
 * Which sign-in protects the founder pages and gateways. Cognito wins when configured; then magic link; then the fixed dev session (development
 * only); otherwise none. A setting that is present but wrong is "none", so the app fails closed (no session anywhere).
 */
export function authMode(env: Record<string, string | undefined>): AuthMode {
  try {
    if (readAuthConfig(env)) return "cognito";
    if (readMagicConfig(env)) return "magic";
  } catch { return "none"; }
  return isDevEnv(env) ? "dev" : "none";
}

/** True when a real sign-in (Cognito or magic link) guards the pages: no session then means 401 or a redirect to sign in, never the dev session. */
export const signInConfigured = (env: Record<string, string | undefined>): boolean => {
  const m = authMode(env);
  return m === "cognito" || m === "magic";
};
