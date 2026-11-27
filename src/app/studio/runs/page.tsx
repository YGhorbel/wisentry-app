import type { Metadata } from "next";
import { Suspense } from "react";
import { RunsPageLoader } from "@/components/studio/RunsLoader";
import { RunsPage } from "@/components/studio/RunsPage";

export const metadata: Metadata = { title: "Runs", robots: { index: false, follow: false } };

export default function StudioRunsPage() {
  return (
    <Suspense fallback={<RunsPage pending />}>
      <RunsPageLoader />
    </Suspense>
  );
}
