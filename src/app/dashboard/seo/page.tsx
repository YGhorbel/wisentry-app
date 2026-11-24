import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { SeoSection } from "@/components/dashboard/seo-section";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "SEO" };

/** Reads the AI access view (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function SeoLoaded() {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const aiAccess = await loadSection("aiAccess");
  return <SeoSection aiAccess={aiAccess} />;
}

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SeoLoaded />
    </Suspense>
  );
}
