import type { Metadata } from "next";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { AnswersSection } from "@/components/dashboard/answers-section";

export const metadata: Metadata = { title: "Answers" };

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <AnswersSection />
    </Suspense>
  );
}
