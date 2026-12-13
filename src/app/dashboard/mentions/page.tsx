import type { Metadata } from "next";
import { connection } from "next/server";
import { Suspense } from "react";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { MentionsSection } from "@/components/dashboard/mentions-section";
import { readRange, type PageSearchParams as SearchParams } from "@/lib/dashboard/range-param";
import { loadSection } from "@/server/dashboard/load";

export const metadata: Metadata = { title: "Mentions" };

/** Mentions feeds Visibility and Share of Voice; the answers feed the Mention Runs tab. Both load together so a tab switch shows no skeleton. */
async function MentionsLoaded({ searchParams }: { searchParams?: SearchParams }) {
  await connection();
  const range = await readRange(searchParams);
  const [mentions, answers] = await Promise.all([loadSection("mentions", { range }), loadSection("answers", { range })]);
  return <MentionsSection mentions={mentions} answers={answers} />;
}

export default function Page({ searchParams }: { searchParams?: SearchParams } = {}) {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <MentionsLoaded searchParams={searchParams} />
    </Suspense>
  );
}
