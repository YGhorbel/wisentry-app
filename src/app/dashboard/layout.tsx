import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense, type ReactNode } from "react";
import { AppFontScope } from "@/components/app/AppFontScope";
import { DashboardShell } from "@/components/dashboard/shell";
import { currentMode } from "@/server/dashboard/source";

export const metadata: Metadata = {
  title: { default: "My board", template: "%s · Wisentry" },
  robots: { index: false, follow: false },
};

/** The SAMPLE labels show only when the board reads sample data (A2). Read at request time, so a built image follows its runtime DASHBOARD_SOURCE. */
async function ShellForSource({ children }: { children: ReactNode }) {
  await connection();
  let sample = true;
  try { sample = currentMode(process.env) === "sample"; } catch { /* a bad config keeps the labels; the sections show their own error */ }
  return <DashboardShell sample={sample}>{children}</DashboardShell>;
}

export default function DashboardLayout({ children }: { children: ReactNode }) {
  return (
    <AppFontScope>
      <Suspense fallback={null}>
        <ShellForSource>{children}</ShellForSource>
      </Suspense>
    </AppFontScope>
  );
}
