import type { Metadata } from "next";
import { VerifyForm } from "@/components/signin/VerifyForm";

export const metadata: Metadata = { title: "Sign in", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Where the emailed link lands (D3). The token is in the fragment; the form posts it once. */
export default function VerifyPage() {
  return (
    <main id="main" className="flex min-h-screen items-start justify-center bg-page px-4 py-16">
      <div className="flex w-full max-w-sm flex-col gap-4">
        <h1 className="text-3xl text-body">Finish signing in</h1>
        <VerifyForm />
      </div>
    </main>
  );
}
