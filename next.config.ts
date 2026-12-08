import type { NextConfig } from "next";
import { assertBuildEnv } from "./src/lib/build-env";
import { buildCsp } from "./src/lib/csp";

assertBuildEnv(process.env);

// Dev is skipped because HMR needs eval. The policy and why upgrade-insecure-requests is https only: src/lib/csp.ts.
const csp = buildCsp(process.env);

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
