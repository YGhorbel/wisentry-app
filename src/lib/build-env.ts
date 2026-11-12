const REQUIRED_PUBLIC = ["NEXT_PUBLIC_SITE_URL", "NEXT_PUBLIC_TURNSTILE_SITE_KEY"] as const;

/**
 * Public values are baked into the JS at build time. A production image built without them would
 * publish localhost URLs or reject every waitlist signup, so the build stops instead.
 */
export function assertBuildEnv(env: Record<string, string | undefined>): void {
  if (env.DEPLOY_ENV !== "production") return;
  if (env.DASHBOARD_SOURCE?.trim() === "live") throw new Error("Production build cannot set DASHBOARD_SOURCE=live (needs real sign-in, brick 8)");
  const missing = REQUIRED_PUBLIC.filter((k) => !env[k]?.trim());
  if (missing.length > 0) throw new Error(`Production build is missing: ${missing.join(", ")}`);
}
