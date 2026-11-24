import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { AnswersSection } from "@/components/dashboard/answers-section";
import { readRange, type PageSearchParams as SearchParams } from "@/lib/dashboard/range-param";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "Answers" };

/** Reads the answers (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function AnswersLoaded({ searchParams }: { searchParams?: SearchParams }) {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const range = await readRange(searchParams);
  const answers = await loadSection("answers", { range });
  return <AnswersSection answers={answers} />;
}

export default function Page({ searchParams }: { searchParams?: SearchParams } = {}) {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <AnswersLoaded searchParams={searchParams} />
    </Suspense>
  );
}
