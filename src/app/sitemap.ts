import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/seo";
import { getGuides } from "@/lib/guides";
import { blog } from "@/lib/blog";
import { useCases } from "@/lib/use-cases";


/** Live pages only: `/features` is parked and unlinked, so it is left out. */
export default function sitemap(): MetadataRoute.Sitemap {
  const entries = (base: string, items: { slug: string; date: string }[]) =>
    items.map((e) => ({ url: `${SITE_URL}/${base}/${e.slug}`, lastModified: e.date }));

  const guides = getGuides();
  const posts = blog.list();
  const cases = useCases.list();
  const latest = (items: { date: string }[]) => items.map((e) => e.date).sort().at(-1);

  return [
    { url: `${SITE_URL}/`, lastModified: latest([...guides, ...posts, ...cases]) },
    { url: `${SITE_URL}/faqs` },
    { url: `${SITE_URL}/guides`, lastModified: latest(guides) },
    { url: `${SITE_URL}/blog`, lastModified: latest(posts) },
    { url: `${SITE_URL}/use-cases`, lastModified: latest(cases) },
    ...entries("guides", guides),
    ...entries("blog", posts),
    ...entries("use-cases", cases),
  ];
}
