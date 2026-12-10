import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthFrame } from "@/components/app/auth";
import { SigninForm } from "@/components/signin/SigninForm";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false }, referrer: "same-origin" };

/** Magic-link sign-in (D3). `src/proxy.ts` serves this page only when magic-link sign-in is configured (development with AUTH_SESSION_SECRET). */
export default function SigninPage() {
  return (
    <AuthFrame title="Sign in">
      <Suspense fallback={null}>
        <SigninForm />
      </Suspense>
    </AuthFrame>
  );
}
