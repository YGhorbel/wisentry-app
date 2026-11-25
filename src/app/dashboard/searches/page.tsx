import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { SearchesSection } from "@/components/dashboard/searches-section";
import { readRange, type PageSearchParams } from "@/lib/dashboard/range-param";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "Searches" };

/** Reads the prompt research view (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function SearchesLoaded({ searchParams }: { searchParams?: PageSearchParams }) {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const range = await readRange(searchParams);
  const [promptResearch, searches] = await Promise.all([loadSection("promptResearch"), loadSection("searches", { range })]);
  return <SearchesSection promptResearch={promptResearch} searches={searches} />;
}

export default function Page({ searchParams }: { searchParams?: PageSearchParams } = {}) {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SearchesLoaded searchParams={searchParams} />
    </Suspense>
  );
}
