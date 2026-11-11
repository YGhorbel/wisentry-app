import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import "@/components/onboarding/onboarding.css";

export const metadata: Metadata = { title: "Onboarding", robots: { index: false, follow: false } };

/** Dev-only until sign-in exists (D3): the gateway uses a fixed dev session and 404s everywhere else. */
export default function OnboardingPage() {
  if (process.env.DEPLOY_ENV !== "development") notFound();
  return (
    <main id="main" className="bg-page">
      <OnboardingShell />
    </main>
  );
}
