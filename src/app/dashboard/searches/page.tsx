import type { Metadata } from "next";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { SearchesSection } from "@/components/dashboard/searches-section";

export const metadata: Metadata = { title: "Searches" };

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SearchesSection />
    </Suspense>
  );
}
