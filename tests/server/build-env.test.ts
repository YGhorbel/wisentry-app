// @vitest-environment node
import { describe, expect, it } from "vitest";
import { assertBuildEnv } from "@/lib/build-env";

describe("assertBuildEnv", () => {
  it("requires the public site URL and Turnstile site key for production builds", () => {
    expect(() => assertBuildEnv({ DEPLOY_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://wisentry.us" })).toThrow(
      /NEXT_PUBLIC_TURNSTILE_SITE_KEY/,
    );
    expect(() => assertBuildEnv({ DEPLOY_ENV: "production", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "k" })).toThrow(/NEXT_PUBLIC_SITE_URL/);
    expect(() =>
      assertBuildEnv({ DEPLOY_ENV: "production", NEXT_PUBLIC_SITE_URL: "https://wisentry.us", NEXT_PUBLIC_TURNSTILE_SITE_KEY: "k" }),
    ).not.toThrow();
  });

  it("does nothing outside production builds (CI, dev)", () => {
    expect(() => assertBuildEnv({})).not.toThrow();
  });
});
