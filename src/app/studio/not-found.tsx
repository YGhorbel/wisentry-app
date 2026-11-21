import type { Metadata } from "next";
import Link from "next/link";
import { NoEvidenceCard } from "@/components/studio/AnswerStates";

export const metadata: Metadata = { title: "Not found", robots: { index: false, follow: false } };

export default function StudioNotFound() {
  return (
    <div className="mx-auto flex w-full min-w-0 max-w-2xl flex-col gap-4 p-4 sm:p-6">
      <h1 className="text-3xl sm:text-4xl">Page not found</h1>
      <NoEvidenceCard title="We could not find that page" hint="The link may be old, or the playground may not exist." />
      <Link
        href="/studio"
        className="inline-flex min-h-11 w-fit items-center text-sm font-medium text-[#0a6cff] underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a6cff]"
      >
        Back to Studio
      </Link>
    </div>
  );
}
