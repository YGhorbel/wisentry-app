import type { MetadataRoute } from "next";
import { getGuides } from "@/lib/guides";
import { blog } from "@/lib/blog";
import { useCases } from "@/lib/use-cases";

const SITE = process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000";

/** Live pages only: `/features` is parked and unlinked, so it is left out. */
export default function sitemap(): MetadataRoute.Sitemap {
  const entries = (base: string, items: { slug: string; date: string }[]) =>
    items.map((e) => ({ url: `${SITE}/${base}/${e.slug}`, lastModified: e.date }));

  const guides = getGuides();
  const posts = blog.list();
  const cases = useCases.list();
  const latest = (items: { date: string }[]) => items.map((e) => e.date).sort().at(-1);

  return [
    { url: `${SITE}/`, lastModified: latest([...guides, ...posts, ...cases]) },
    { url: `${SITE}/faqs` },
    { url: `${SITE}/guides`, lastModified: latest(guides) },
    { url: `${SITE}/blog`, lastModified: latest(posts) },
    { url: `${SITE}/use-cases`, lastModified: latest(cases) },
    ...entries("guides", guides),
    ...entries("blog", posts),
    ...entries("use-cases", cases),
  ];
}
