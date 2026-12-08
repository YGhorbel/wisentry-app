import { describe, expect, it } from "vitest";
import { buildCsp } from "@/lib/csp";

const UPGRADE = "upgrade-insecure-requests";

describe("buildCsp", () => {
  it("keeps upgrade-insecure-requests for a production build", () => {
    expect(buildCsp({ DEPLOY_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://wisentry.us" })).toContain(UPGRADE);
  });

  it("keeps upgrade-insecure-requests when the site is served over https", () => {
    expect(buildCsp({ DEPLOY_ENV: "development", NEXT_PUBLIC_SITE_URL: "https://staging.example.test" })).toContain(UPGRADE);
  });

  // Local compose serves plain http. Chrome upgrades subresources on any origin that is not localhost (0.0.0.0, a LAN IP),
  // so every /_next/static script fails over https, the page never hydrates and Studio stays on its skeletons.
  it.each([["http://localhost:3000"], [undefined], [""]])("drops upgrade-insecure-requests off https (site URL %s)", (site) => {
    const csp = buildCsp({ DEPLOY_ENV: "development", NEXT_PUBLIC_SITE_URL: site });
    expect(csp).not.toContain(UPGRADE);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'self'");
  });

  it("keeps the rest of the policy in both modes", () => {
    const on = buildCsp({ DEPLOY_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://wisentry.us" });
    const off = buildCsp({ DEPLOY_ENV: "development", NEXT_PUBLIC_SITE_URL: "http://localhost:3000" });
    expect(on).toBe(`${off}; ${UPGRADE}`);
    expect(off).toContain("script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com");
  });
});
