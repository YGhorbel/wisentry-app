import type { Metadata } from "next";
import { ContentIndex } from "@/components/content/ContentIndex";
import { PageShell } from "@/components/site/PageShell";
import { blog } from "@/lib/blog";
import { COPY } from "./copy";

const TITLE = "Blog | Wisentry";

export const metadata: Metadata = {
  title: TITLE,
  description: COPY.intro,
  openGraph: { title: TITLE, description: COPY.intro, siteName: "Wisentry", type: "website" },
};

export default function Page() {
  return (
    <PageShell>
      <ContentIndex copy={COPY} items={blog.list()} />
    </PageShell>
  );
}
