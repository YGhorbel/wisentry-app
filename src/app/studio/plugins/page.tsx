import type { Metadata } from "next";
import { Suspense } from "react";
import { StudioListLoader } from "@/components/studio/StudioListLoader";
import { StudioListPage } from "@/components/studio/StudioListPage";

export const metadata: Metadata = { title: "Plugins", robots: { index: false, follow: false } };

export default function PluginsPage() {
  return (
    <Suspense fallback={<StudioListPage kind="plugins" />}>
      <StudioListLoader kind="plugins" />
    </Suspense>
  );
}
