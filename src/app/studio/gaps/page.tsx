import type { Metadata } from "next";
import { Suspense } from "react";
import { GapsPageLoader } from "@/components/studio/GapsLoader";
import { GapsPage } from "@/components/studio/GapsPage";

export const metadata: Metadata = { title: "AI sources and gaps", robots: { index: false, follow: false } };

export default function StudioGapsPage() {
  return (
    <Suspense fallback={<GapsPage pending />}>
      <GapsPageLoader />
    </Suspense>
  );
}
