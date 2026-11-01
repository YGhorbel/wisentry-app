import type { Metadata } from "next";
import { ContentIndex } from "@/components/content/ContentIndex";
import { PageShell } from "@/components/site/PageShell";
import { useCases } from "@/lib/use-cases";
import { COPY } from "./copy";

const TITLE = "Use cases | Wisentry";

export const metadata: Metadata = {
  title: TITLE,
  description: COPY.intro,
  openGraph: { title: TITLE, description: COPY.intro, siteName: "Wisentry", type: "website" },
};

export default function Page() {
  return (
    <PageShell>
      <ContentIndex copy={COPY} items={useCases.list()} />
    </PageShell>
  );
}
