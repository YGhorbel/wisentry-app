import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { InboxBadgeLoader } from "@/components/studio/InboxLoader";
import { StudioShell } from "@/components/studio/StudioShell";

export const metadata: Metadata = {
  title: { default: "Studio", template: "%s · Wisentry Studio" },
  robots: { index: false, follow: false },
};

export default function StudioLayout({ children }: { children: ReactNode }) {
  return (
    <StudioShell
      inboxBadge={
        <Suspense fallback={null}>
          <InboxBadgeLoader />
        </Suspense>
      }
    >
      {children}
    </StudioShell>
  );
}
