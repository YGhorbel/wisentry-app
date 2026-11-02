import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ContentIndex } from "@/components/content/ContentIndex";
import { PageShell } from "@/components/site/PageShell";
import { blog } from "@/lib/blog";
import { COPY } from "./copy";

const TITLE = "Blog: Notes for B2C Founders | Wisentry";
const DESCRIPTION = `${COPY.intro} Practical takes on validating demand, choosing markets and spending carefully.`;

export const metadata: Metadata = pageMetadata({ title: TITLE, description: DESCRIPTION, path: "/blog" });

export default function Page() {
  return (
    <PageShell>
      <ContentIndex copy={COPY} items={blog.list()} />
    </PageShell>
  );
}
