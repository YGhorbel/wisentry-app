import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CompetitorsSettings } from "@/components/dashboard/settings-view";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "Competitors" };

/** Reads the watched pages (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function CompetitorsLoaded() {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const pageWatches = await loadSection("pageWatches");
  return <CompetitorsSettings pageWatches={pageWatches} />;
}

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <CompetitorsLoaded />
    </Suspense>
  );
}
