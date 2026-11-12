import type { Metadata } from "next";
import { Suspense } from "react";
import { SourcesSection } from "@/components/dashboard/sources-section";

export const metadata: Metadata = { title: "Sources" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <SourcesSection />
    </Suspense>
  );
}
