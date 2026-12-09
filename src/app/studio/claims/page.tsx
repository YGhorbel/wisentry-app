import type { Metadata } from "next";
import { Suspense } from "react";
import { ClaimsPageLoader } from "@/components/studio/ClaimsLoader";
import { ClaimsPage } from "@/components/studio/ClaimsPage";

export const metadata: Metadata = { title: "AI claims", robots: { index: false, follow: false } };

export default function StudioClaimsPage() {
  return (
    <Suspense fallback={<ClaimsPage pending />}>
      <ClaimsPageLoader />
    </Suspense>
  );
}
