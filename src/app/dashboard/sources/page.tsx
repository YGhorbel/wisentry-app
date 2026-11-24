import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { SourcesSection } from "@/components/dashboard/sources-section";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "Sources" };

/** Reads the citations view (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function SourcesLoaded() {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const sources = await loadSection("sources", { range: 30 });
  return <SourcesSection sources={sources} />;
}

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <SourcesLoaded />
    </Suspense>
  );
}
