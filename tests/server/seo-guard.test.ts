// @vitest-environment node
import { afterEach, describe, expect, it, vi } from "vitest";

const load = async () => (await import("@/lib/seo")).SITE_URL;

describe("SITE_URL guard", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it("throws on an AWS production build without NEXT_PUBLIC_SITE_URL", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("DEPLOY_ENV", "production");
    await expect(load()).rejects.toThrow(/NEXT_PUBLIC_SITE_URL/);
  });

  it("uses the configured URL without a trailing slash", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://wisentry.us/");
    vi.stubEnv("DEPLOY_ENV", "production");
    expect(await load()).toBe("https://wisentry.us");
  });

  it("falls back to localhost outside production", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "");
    vi.stubEnv("DEPLOY_ENV", "");
    expect(await load()).toBe("http://localhost:3000");
  });
});
