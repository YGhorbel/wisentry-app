import { SITE_NAME, siteUrl } from "@/lib/seo";

const ORG_ID = siteUrl("/#organization");

export function siteJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": ORG_ID,
        name: SITE_NAME,
        url: siteUrl("/"),
        logo: siteUrl("/brand/apple-touch-icon.png"),
      },
      { "@type": "WebSite", "@id": siteUrl("/#website"), name: SITE_NAME, url: siteUrl("/"), publisher: { "@id": ORG_ID } },
    ],
  };
}

export function articleJsonLd(entry: { title: string; summary: string; slug: string; date: string }, base: string) {
  const url = siteUrl(`/${base}/${entry.slug}`);
  return {
    "@context": "https://schema.org",
    "@type": "Article",
    headline: entry.title,
    description: entry.summary,
    datePublished: entry.date,
    mainEntityOfPage: url,
    url,
    author: { "@id": ORG_ID },
    publisher: { "@type": "Organization", "@id": ORG_ID, name: SITE_NAME },
  };
}

const SECTION_NAMES: Record<string, string> = { guides: "Guides", blog: "Blog", "use-cases": "Use cases" };

export function breadcrumbJsonLd(entry: { title: string; slug: string }, base: string) {
  const crumbs = [
    { name: SITE_NAME, url: siteUrl("/") },
    { name: SECTION_NAMES[base] ?? base, url: siteUrl(`/${base}`) },
    { name: entry.title, url: siteUrl(`/${base}/${entry.slug}`) },
  ];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({ "@type": "ListItem", position: i + 1, name: c.name, item: c.url })),
  };
}
