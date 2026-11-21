import type { Metadata } from "next";
import { SettingsPage } from "@/components/studio/SettingsPage";

export const metadata: Metadata = { title: "Settings", robots: { index: false, follow: false } };

export default function StudioSettingsPage() {
  return <SettingsPage />;
}
