import type { Metadata } from "next";
import { Suspense } from "react";
import { AnswersSection } from "@/components/dashboard/answers-section";

export const metadata: Metadata = { title: "Answers" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <AnswersSection />
    </Suspense>
  );
}
