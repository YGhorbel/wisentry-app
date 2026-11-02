import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ContentIndex } from "@/components/content/ContentIndex";
import { PageShell } from "@/components/site/PageShell";
import { blog } from "@/lib/blog";
import { COPY } from "./copy";

const TITLE = "Blog | Wisentry";

export const metadata: Metadata = pageMetadata({ title: TITLE, description: COPY.intro, path: "/blog" });

export default function Page() {
  return (
    <PageShell>
      <ContentIndex copy={COPY} items={blog.list()} />
    </PageShell>
  );
}
