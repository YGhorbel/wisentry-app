import type { Metadata } from "next";
import { AuthFrame } from "@/components/app/auth";
import { VerifyForm } from "@/components/signin/VerifyForm";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false }, referrer: "same-origin" };

/** Where the emailed link lands (D3). The token is in the fragment; the form posts it once. */
export default function VerifyPage() {
  return (
    <AuthFrame title="Finish signing in">
      <VerifyForm />
    </AuthFrame>
  );
}
