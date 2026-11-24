import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { SearchesSection } from "@/components/dashboard/searches-section";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "Searches" };

/** Reads the prompt research view (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function SearchesLoaded() {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const promptResearch = await loadSection("promptResearch");
  return <SearchesSection promptResearch={promptResearch} />;
}

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SearchesLoaded />
    </Suspense>
  );
}
