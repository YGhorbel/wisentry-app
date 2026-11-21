import type { Metadata } from "next";
import { Suspense } from "react";
import { InboxPageLoader } from "@/components/studio/InboxLoader";
import { InboxPage } from "@/components/studio/InboxPage";

export const metadata: Metadata = { title: "Inbox", robots: { index: false, follow: false } };

export default function StudioInboxPage() {
  return (
    <Suspense fallback={<InboxPage />}>
      <InboxPageLoader />
    </Suspense>
  );
}
