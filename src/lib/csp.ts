// Static site, so no per-request nonce: inline scripts (Next bootstrap) need 'unsafe-inline'.
// Remote images: sample portraits from cdn.21st.dev.
// Cloudflare Turnstile (waitlist bot check) loads a script and an iframe from challenges.cloudflare.com.
const BASE = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: https://cdn.21st.dev",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src https://challenges.cloudflare.com",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
];

/**
 * The Content-Security-Policy for production builds (next.config.ts adds it only when NODE_ENV=production).
 * `upgrade-insecure-requests` is kept only when the site is served over https (a production deploy, or an https site URL).
 * A local production build (compose) is served over plain http, and browsers upgrade subresources on any origin that is
 * not localhost (http://0.0.0.0:3000, a LAN address): every /_next/static script then fails over https, React never
 * hydrates and client pages such as /studio/runs stay on their loading skeletons.
 */
export function buildCsp(env: Record<string, string | undefined>): string {
  const https = env.DEPLOY_ENV === "production" || /^https:\/\//i.test(env.NEXT_PUBLIC_SITE_URL?.trim() ?? "");
  return [...BASE, ...(https ? ["upgrade-insecure-requests"] : [])].join("; ");
}
