import type { Metadata } from "next";
import { RunsPage } from "@/components/studio/RunsPage";

export const metadata: Metadata = { title: "Runs", robots: { index: false, follow: false } };

export default function StudioRunsPage() {
  return <RunsPage />;
}
