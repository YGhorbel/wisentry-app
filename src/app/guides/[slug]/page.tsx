import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { JsonLd } from "@/components/site/JsonLd";
import { articleJsonLd, breadcrumbJsonLd } from "@/lib/json-ld";
import { notFound } from "next/navigation";
import { GuidePost } from "@/components/guides/GuidePost";
import { PageShell } from "@/components/site/PageShell";
import { getGuide, getGuides } from "@/lib/guides";

type Props = { params: Promise<{ slug: string }> };

/** With cacheComponents this must return at least one entry, so an empty folder yields a slug that 404s. */
export function generateStaticParams() {
  const slugs = getGuides().map((g) => ({ slug: g.slug }));
  return slugs.length ? slugs : [{ slug: "none" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const guide = getGuide((await params).slug);
  if (!guide) return { title: "Guide not found | Wisentry" };
  const title = `${guide.title} | Wisentry`;
  return pageMetadata({
    title,
    description: guide.summary,
    path: `/guides/${guide.slug}`,
    type: "article",
  });
}

export default async function GuidePage({ params }: Props) {
  const guide = getGuide((await params).slug);
  if (!guide) notFound();
  const more = getGuides().filter((g) => g.slug !== guide.slug).slice(0, 3);
  return (
    <PageShell>
      <JsonLd data={articleJsonLd(guide, "guides")} />
      <JsonLd data={breadcrumbJsonLd(guide, "guides")} />
      <GuidePost guide={guide} more={more} />
    </PageShell>
  );
}
