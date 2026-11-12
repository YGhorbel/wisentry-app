import type { Metadata } from "next";
import { Suspense } from "react";
import { SeoSection } from "@/components/dashboard/seo-section";

export const metadata: Metadata = { title: "SEO" };

export default function Page() {
  return (
    <Suspense fallback={null}>
      <SeoSection />
    </Suspense>
  );
}
