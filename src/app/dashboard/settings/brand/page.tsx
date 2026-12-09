import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { BrandSettings } from "@/components/dashboard/settings-view";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { loadSection } from "@/server/dashboard/load";
import { updateVisSettings } from "../actions";

export const metadata: Metadata = { title: "Brand" };

/** Reads the settings (sample by default; live only in dev) for the crawl page cap (Q5). Runs inside the Suspense below, so the load never blocks the shell. */
async function BrandLoaded() {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const settings = await loadSection("settings");
  // Writes only on live data; the sample stays read-only.
  if (settings.mode !== "live" || settings.status !== "ok") return <BrandSettings />;
  return <BrandSettings crawlCap={{ value: settings.data.crawlPageCap ?? null, save: updateVisSettings }} />;
}

export default function Page() {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <BrandLoaded />
    </Suspense>
  );
}
