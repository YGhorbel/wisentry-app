import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OnboardingShell } from "@/components/onboarding/OnboardingShell";
import { authMode } from "@/server/auth/mode";
import "@/components/onboarding/onboarding.css";

export const metadata: Metadata = { title: "Onboarding", robots: { index: false, follow: false } };

/**
 * Open once a sign-in guards it (D3; `src/proxy.ts` sends visitors without a session to sign in), or in development with the dev session. A 404 otherwise.
 * The onboarding frame renders the page's `main#main` (B6, #246).
 */
export default function OnboardingPage() {
  if (authMode(process.env) === "none") notFound();
  return <OnboardingShell />;
}
