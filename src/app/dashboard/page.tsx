import { connection } from "next/server";
import { Suspense } from "react";
import { OverviewView } from "@/components/dashboard/overview-view";
import { StateSkeleton } from "@/components/dashboard/state-skeleton";
import { readRange, type PageSearchParams } from "@/lib/dashboard/range-param";
import { parseModel } from "@/lib/dashboard/source/params";
import { loadBoard } from "@/server/dashboard/board";

export const metadata = { title: "My board" };

/** Live mode: the widgets read the signed-in project's sections. Sample mode: nothing is loaded and the widgets keep their sample data. */
async function BoardLoaded({ searchParams }: { searchParams?: PageSearchParams }) {
  await connection();
  const range = await readRange(searchParams);
  const model = parseModel((await searchParams)?.model);
  const live = await loadBoard({ range, model });
  return <OverviewView live={live ?? undefined} />;
}

export default function Page({ searchParams }: { searchParams?: PageSearchParams } = {}) {
  return (
    <Suspense fallback={<StateSkeleton />}>
      <BoardLoaded searchParams={searchParams} />
    </Suspense>
  );
}
