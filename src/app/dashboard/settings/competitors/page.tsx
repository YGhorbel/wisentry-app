import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { CompetitorsSettings } from "@/components/dashboard/settings-view";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { loadSection } from "@/server/dashboard/load";
import { addPageWatch, removePageWatch } from "../actions";

export const metadata: Metadata = { title: "Competitors" };

/** Reads the watched pages and the competitors (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function CompetitorsLoaded() {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const [pageWatches, settings] = await Promise.all([loadSection("pageWatches"), loadSection("settings")]);
  // Writes only on live data; the sample stays read-only. The Add dialog needs the competitors' entity ids, which only the live settings carry.
  if (pageWatches.mode !== "live") return <CompetitorsSettings pageWatches={pageWatches} />;
  const competitors = settings.status === "ok" ? settings.data.competitors.flatMap((c) => (c.id ? [{ id: c.id, name: c.name }] : [])) : [];
  return <CompetitorsSettings pageWatches={pageWatches} competitors={competitors} watchActions={{ add: addPageWatch, remove: removePageWatch }} />;
}

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <CompetitorsLoaded />
    </Suspense>
  );
}
