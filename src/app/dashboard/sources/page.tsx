import type { Metadata } from "next";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { SourcesSection } from "@/components/dashboard/sources-section";

export const metadata: Metadata = { title: "Sources" };

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SourcesSection />
    </Suspense>
  );
}
