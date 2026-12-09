import type { Metadata } from "next";
import { Suspense } from "react";
import { SigninForm } from "@/components/signin/SigninForm";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false }, referrer: "same-origin" };

/** Magic-link sign-in (D3). `src/proxy.ts` serves this page only when magic-link sign-in is configured (development with AUTH_SESSION_SECRET). */
export default function SigninPage() {
  return (
    <main id="main" className="flex min-h-screen items-start justify-center bg-page px-4 py-16">
      <div className="flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-3xl text-body">Sign in</h1>
        <p className="text-sm text-muted">We will email you a link. No password.</p>
        <Suspense fallback={null}>
          <SigninForm />
        </Suspense>
      </div>
    </main>
  );
}
