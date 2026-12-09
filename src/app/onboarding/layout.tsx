import type { ReactNode } from "react";
import { AppFontScope } from "@/components/app/AppFontScope";

/** Onboarding is an app screen: Geist and Geist Mono (docs/design-brief.md). */
export default function OnboardingLayout({ children }: { children: ReactNode }) {
  return <AppFontScope>{children}</AppFontScope>;
}
