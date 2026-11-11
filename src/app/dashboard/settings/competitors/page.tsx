import type { Metadata } from "next";
import { CompetitorsSettings } from "@/components/dashboard/settings-view";

export const metadata: Metadata = { title: "Competitors" };

export default function Page() {
  return <CompetitorsSettings />;
}
