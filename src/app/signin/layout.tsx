import type { ReactNode } from "react";
import { AppFontScope } from "@/components/app/AppFontScope";

/** Sign-in and its verify step are app screens: Geist and Geist Mono (docs/design-brief.md). */
export default function SigninLayout({ children }: { children: ReactNode }) {
  return <AppFontScope>{children}</AppFontScope>;
}
