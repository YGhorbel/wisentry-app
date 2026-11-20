import type { Metadata } from "next";
import { Suspense } from "react";
import { StudioListLoader } from "@/components/studio/StudioListLoader";
import { StudioListPage } from "@/components/studio/StudioListPage";

export const metadata: Metadata = { title: "Scheduled", robots: { index: false, follow: false } };

export default function ScheduledPage() {
  return (
    <Suspense fallback={<StudioListPage kind="scheduled" />}>
      <StudioListLoader kind="scheduled" />
    </Suspense>
  );
}
