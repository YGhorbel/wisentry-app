import type { Metadata } from "next";
import { GuideIndex } from "@/components/guides/GuideIndex";
import { PageShell } from "@/components/site/PageShell";
import { getGuides } from "@/lib/guides";

const TITLE = "Guides | Wisentry";
const DESCRIPTION = "Short, practical methods for finding real demand before you build.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, siteName: "Wisentry", type: "website" },
};

export default function GuidesPage() {
  return (
    <PageShell>
      <GuideIndex guides={getGuides()} />
    </PageShell>
  );
}
