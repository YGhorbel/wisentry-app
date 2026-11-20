import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";

const SITE = SITE_URL;

export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: ["/dashboard", "/studio"] },
    sitemap: `${SITE}/sitemap.xml`,
  };
}
