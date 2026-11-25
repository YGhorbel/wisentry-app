import { describe, expect, it, vi } from "vitest";
import { metadata } from "@/app/layout";
import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { SITE_NAME, SITE_URL } from "@/lib/seo";

vi.mock("next/font/google", () => {
  const font = () => ({ variable: "", className: "" });
  return { Space_Grotesk: font, Inter: font, JetBrains_Mono: font };
});

describe("SEO metadata reads the shared constants", () => {
  it("layout uses SITE_NAME and SITE_URL", () => {
    const og = metadata.openGraph as { siteName?: string; images?: { alt?: string }[] };
    expect(og.siteName).toBe(SITE_NAME);
    expect(og.images?.[0]?.alt).toBe(SITE_NAME);
    expect(String(metadata.metadataBase)).toContain(new URL(SITE_URL).host);
  });

  it("robots and sitemap point at SITE_URL", () => {
    expect(robots().sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    expect(sitemap().every((e) => e.url.startsWith(SITE_URL))).toBe(true);
  });
});
