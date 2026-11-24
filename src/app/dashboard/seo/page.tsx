import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { SeoSection } from "@/components/dashboard/seo-section";
import { readRange, type PageSearchParams } from "@/lib/dashboard/range-param";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "SEO" };

/** Reads the SEO and AI access views (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function SeoLoaded({ searchParams }: { searchParams?: PageSearchParams }) {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const range = await readRange(searchParams);
  const [seo, aiAccess] = await Promise.all([loadSection("seo", { range }), loadSection("aiAccess")]);
  return <SeoSection seo={seo} aiAccess={aiAccess} />;
}

export default function Page({ searchParams }: { searchParams?: PageSearchParams } = {}) {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SeoLoaded searchParams={searchParams} />
    </Suspense>
  );
}
