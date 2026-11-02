import type { Metadata } from "next";
import { pageMetadata } from "@/lib/seo";
import { GuideIndex } from "@/components/guides/GuideIndex";
import { PageShell } from "@/components/site/PageShell";
import { getGuides } from "@/lib/guides";

const TITLE = "Guides: Find Real Demand Before You Build | Wisentry";
const DESCRIPTION = "Short, practical methods for finding real demand before you build: how to read market signals and tell a real need from noise.";

export const metadata: Metadata = pageMetadata({ title: TITLE, description: DESCRIPTION, path: "/guides" });

export default function GuidesPage() {
  return (
    <PageShell>
      <GuideIndex guides={getGuides()} />
    </PageShell>
  );
}
