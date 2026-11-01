import type { MetadataRoute } from "next";
import { getGuides } from "@/lib/guides";
import { blog } from "@/lib/blog";
import { useCases } from "@/lib/use-cases";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/** Live pages only: `/features` is parked and unlinked, so it is left out. */
export default function sitemap(): MetadataRoute.Sitemap {
  const entries = (base: string, items: { slug: string; date: string }[]) =>
    items.map((e) => ({ url: `${SITE}/${base}/${e.slug}`, lastModified: e.date }));

  return [
    { url: SITE },
    { url: `${SITE}/faqs` },
    { url: `${SITE}/guides` },
    { url: `${SITE}/blog` },
    { url: `${SITE}/use-cases` },
    ...entries("guides", getGuides()),
    ...entries("blog", blog.list()),
    ...entries("use-cases", useCases.list()),
  ];
}
