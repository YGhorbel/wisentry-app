import type { Metadata } from "next";
import { Suspense, type ReactNode } from "react";
import { AppFontScope } from "@/components/app/AppFontScope";
import { AccountMenu } from "@/components/app/shell/AccountMenu";
import { AccountMenuLoader } from "@/components/app/shell/AccountMenuLoader";
import { FinishSetupLoader } from "@/components/app/shell/FinishSetupLoader";
import { ClassViewLoader } from "@/components/studio/ClassViewLoader";
import { InboxBadgeLoader } from "@/components/studio/InboxLoader";
import { StudioShell } from "@/components/studio/StudioShell";

export const metadata: Metadata = {
  title: { default: "Studio", template: "%s · Wisentry Studio" },
  robots: { index: false, follow: false },
};

export default function StudioLayout({ children }: { children: ReactNode }) {
  return (
    <AppFontScope>
      <StudioShell
        inboxBadge={
          <Suspense fallback={null}>
            <InboxBadgeLoader />
          </Suspense>
        }
        account={
          <Suspense fallback={<AccountMenu signOut={false} />}>
            <AccountMenuLoader />
          </Suspense>
        }
        setupBanner={
          <Suspense fallback={null}>
            <FinishSetupLoader />
          </Suspense>
        }
        classSync={
          <Suspense fallback={null}>
            <ClassViewLoader />
          </Suspense>
        }
      >
        {children}
      </StudioShell>
    </AppFontScope>
  );
}
