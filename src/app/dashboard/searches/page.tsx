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
  const [promptResearch, searches] = await Promise.all([loadSection("promptResearch"), loadSection("searches", { range: 30 })]);
  return <SearchesSection promptResearch={promptResearch} searches={searches} />;
}

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SearchesLoaded />
    </Suspense>
  );
}
