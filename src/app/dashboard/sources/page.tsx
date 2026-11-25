import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { SourcesSection } from "@/components/dashboard/sources-section";
import { readRange, type PageSearchParams } from "@/lib/dashboard/range-param";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "Sources" };

/** Reads the citations view (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function SourcesLoaded({ searchParams }: { searchParams?: PageSearchParams }) {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const range = await readRange(searchParams);
  const sources = await loadSection("sources", { range });
  return <SourcesSection sources={sources} />;
}

export default function Page({ searchParams }: { searchParams?: PageSearchParams } = {}) {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SourcesLoaded searchParams={searchParams} />
    </Suspense>
  );
}
