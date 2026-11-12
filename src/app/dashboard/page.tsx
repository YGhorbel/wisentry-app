import type { Metadata } from "next";
import { OverviewView } from "@/components/dashboard/overview-view";

export const metadata: Metadata = { title: "My board" };

export default function Page() {
  return <OverviewView />;
}
