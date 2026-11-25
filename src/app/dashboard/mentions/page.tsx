import type { Metadata } from "next";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { MentionsSection } from "@/components/dashboard/mentions-section";

export const metadata: Metadata = { title: "Mentions" };

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <MentionsSection />
    </Suspense>
  );
}
