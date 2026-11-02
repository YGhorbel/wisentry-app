import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ContentIndex } from "@/components/content/ContentIndex";
import { PageShell } from "@/components/site/PageShell";
import { useCases } from "@/lib/use-cases";
import { COPY } from "./copy";

const TITLE = "Use cases | Wisentry";

export const metadata: Metadata = pageMetadata({ title: TITLE, description: COPY.intro, path: "/use-cases" });

export default function Page() {
  return (
    <PageShell>
      <ContentIndex copy={COPY} items={useCases.list()} />
    </PageShell>
  );
}
