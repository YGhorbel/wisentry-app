import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { ContentIndex } from "@/components/content/ContentIndex";
import { PageShell } from "@/components/site/PageShell";
import { useCases } from "@/lib/use-cases";
import { COPY } from "./copy";

const TITLE = "Use Cases: How Founders Use Wisentry | Wisentry";
const DESCRIPTION = `${COPY.intro} Real decisions like choosing a first market, sharpening your message and picking experiments.`;

export const metadata: Metadata = pageMetadata({ title: TITLE, description: DESCRIPTION, path: "/use-cases" });

export default function Page() {
  return (
    <PageShell>
      <ContentIndex copy={COPY} items={useCases.list()} />
    </PageShell>
  );
}
