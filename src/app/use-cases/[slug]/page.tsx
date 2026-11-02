import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { JsonLd } from "@/components/site/JsonLd";
import { articleJsonLd, breadcrumbJsonLd } from "@/lib/json-ld";
import { notFound } from "next/navigation";
import { ContentPost } from "@/components/content/ContentPost";
import { PageShell } from "@/components/site/PageShell";
import { useCases } from "@/lib/use-cases";
import { COPY } from "../copy";

type Props = { params: Promise<{ slug: string }> };

/** With cacheComponents this must return at least one entry, so an empty folder yields a slug that 404s. */
export function generateStaticParams() {
  const slugs = useCases.list().map((e) => ({ slug: e.slug }));
  return slugs.length ? slugs : [{ slug: "none" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const entry = useCases.get((await params).slug);
  if (!entry) return { title: "Use case not found | Wisentry" };
  const title = `${entry.title} | Wisentry`;
  return pageMetadata({
    title,
    description: entry.summary,
    path: `/use-cases/${entry.slug}`,
    type: "article",
  });
}

export default async function Page({ params }: Props) {
  const entry = useCases.get((await params).slug);
  if (!entry) notFound();
  const more = useCases.list().filter((e) => e.slug !== entry.slug).slice(0, 3);
  return (
    <PageShell>
      <JsonLd data={articleJsonLd(entry, "use-cases")} />
      <JsonLd data={breadcrumbJsonLd(entry, "use-cases")} />
      <ContentPost entry={entry} more={more} copy={COPY} />
    </PageShell>
  );
}
