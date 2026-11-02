import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { JsonLd } from "@/components/site/JsonLd";
import { articleJsonLd, breadcrumbJsonLd } from "@/lib/json-ld";
import { notFound } from "next/navigation";
import { ContentPost } from "@/components/content/ContentPost";
import { PageShell } from "@/components/site/PageShell";
import { blog } from "@/lib/blog";
import { COPY } from "../copy";

type Props = { params: Promise<{ slug: string }> };

/** With cacheComponents this must return at least one entry, so an empty folder yields a slug that 404s. */
export function generateStaticParams() {
  const slugs = blog.list().map((e) => ({ slug: e.slug }));
  return slugs.length ? slugs : [{ slug: "none" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const entry = blog.get((await params).slug);
  if (!entry) return { title: "Post not found | Wisentry" };
  const title = `${entry.title} | Wisentry`;
  return pageMetadata({
    title,
    description: entry.summary,
    path: `/blog/${entry.slug}`,
    type: "article",
  });
}

export default async function Page({ params }: Props) {
  const entry = blog.get((await params).slug);
  if (!entry) notFound();
  const more = blog.list().filter((e) => e.slug !== entry.slug).slice(0, 3);
  return (
    <PageShell>
      <JsonLd data={articleJsonLd(entry, "blog")} />
      <JsonLd data={breadcrumbJsonLd(entry, "blog")} />
      <ContentPost entry={entry} more={more} copy={COPY} />
    </PageShell>
  );
}
