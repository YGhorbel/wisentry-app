import type { NextConfig } from "next";
import { assertBuildEnv } from "./src/lib/build-env";

assertBuildEnv(process.env);

// Static site, so no per-request nonce: inline scripts (Next bootstrap) need 'unsafe-inline'.
// Dev is skipped because HMR needs eval. Remote images: sample portraits from cdn.21st.dev.
// Cloudflare Turnstile (waitlist bot check) loads a script and an iframe from challenges.cloudflare.com.
const csp = [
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
  "upgrade-insecure-requests",
].join("; ");

const nextConfig: NextConfig = {
  /* config options here */
  poweredByHeader: false,
  // Self-contained server for the Docker image (see Dockerfile).
  output: "standalone",
  cacheComponents: true,
  partialPrefetching: true,
  // CloudFront forwards the viewer's Host, so the Server Action CSRF check normally sees wisentry.us;
  // listing the public hosts keeps it working if Host forwarding is ever turned off.
  experimental: {
    serverActions: { allowedOrigins: ["wisentry.us", "www.wisentry.us"] },
  },
  // Dev only: lets phones on the same Wi-Fi load dev scripts and HMR.
  allowedDevOrigins: ["192.168.*.*", "10.*.*.*"],
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains" },
          ...(process.env.NODE_ENV === "production" ? [{ key: "Content-Security-Policy", value: csp }] : []),
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
