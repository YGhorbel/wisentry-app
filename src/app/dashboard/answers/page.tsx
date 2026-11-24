import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { AnswersSection } from "@/components/dashboard/answers-section";
import type { RangeDays } from "@/lib/dashboard/data";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "Answers" };

type SearchParams = Promise<Record<string, string | string[] | undefined>>;

/** Reads the answers (sample by default; live only in dev). Runs inside the Suspense below, so the data load never blocks the shell. */
async function AnswersLoaded({ searchParams }: { searchParams?: SearchParams }) {
  await connection(); // request-time data: load.ts reads the clock, which cannot be prerendered
  const raw = Number((await searchParams)?.range);
  const range: RangeDays = raw === 7 || raw === 90 ? raw : 30;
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
