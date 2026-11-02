import type { Metadata } from "next";

export const SITE_NAME = "Wisentry";
const OG_IMAGE = { url: "/brand/og-image.png", width: 1200, height: 630, alt: SITE_NAME };

/** Origin for canonicals, sitemap and OG tags. A production deploy without it would publish localhost URLs, so it throws there. */
export const SITE_URL = (() => {
  const url = process.env.NEXT_PUBLIC_SITE_URL?.trim();
  const production = process.env.VERCEL_ENV === "production" || process.env.DEPLOY_ENV === "production";
  if (!url && production) {
    throw new Error("NEXT_PUBLIC_SITE_URL must be set for production builds");
  }
  return (url || "http://localhost:3000").replace(/\/$/, "");
})();

export function siteUrl(path = ""): string {
  return `${SITE_URL}${path}`;
}

type PageMeta = { title: string; description: string; path: string; type?: "website" | "article" };

/**
 * Canonical, Open Graph and Twitter tags in one place. A page that sets `openGraph`
 * replaces the layout's whole object (images included), so each page must restate them.
 */
export function pageMetadata({ title, description, path, type = "website" }: PageMeta): Metadata {
  return {
    title,
    description,
    alternates: { canonical: path },
    openGraph: { title, description, siteName: SITE_NAME, type, url: path, images: [OG_IMAGE] },
    twitter: { card: "summary_large_image", title, description, images: [OG_IMAGE.url] },
  };
}
