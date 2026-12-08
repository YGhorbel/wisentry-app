"use client";

import { Button } from "@/components/shadcn/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/shadcn/empty";
import { Skeleton } from "@/components/shadcn/skeleton";
import { SAMPLE_PLUGINS, SAMPLE_SCHEDULES } from "@/lib/studio";
import { SampleBadge } from "./SampleBadge";
import { PluginRowCard, ScheduleRowCard } from "./StudioRowCards";
import { useStudioFetch, type StudioKind } from "./useStudioFetch";

const COPY = {
  plugins: { title: "Plugins", intro: "The integrations Wisentry can read from.", empty: "No plugins available yet." },
  scheduled: { title: "Scheduled", intro: "Jobs that run on their own.", empty: "No scheduled jobs for this project." },
} as const;
const list = "m-0 flex list-none flex-col gap-3 p-0";

function Skeletons() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-3">
      {[0, 1, 2].map((n) => (
        <Skeleton key={n} className="h-20 w-full rounded-xl motion-reduce:animate-none" />
      ))}
    </div>
  );
}

function Rows({ kind, rows }: { kind: StudioKind; rows: readonly (typeof SAMPLE_PLUGINS.rows)[number][] | readonly (typeof SAMPLE_SCHEDULES.rows)[number][] }) {
  if (rows.length === 0) {
    return (
      <Empty className="border border-[#d9e6fa]">
        <EmptyHeader>
          <EmptyTitle>{COPY[kind].empty}</EmptyTitle>
          <EmptyDescription>Nothing to show here yet.</EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }
  return (
    <ul className={list}>
      {kind === "plugins"
        ? (rows as typeof SAMPLE_PLUGINS.rows).map((row) => <PluginRowCard key={row.id} row={row} />)
        : (rows as typeof SAMPLE_SCHEDULES.rows).map((row) => <ScheduleRowCard key={row.job} row={row} />)}
    </ul>
  );
}

function Live({ kind }: { kind: StudioKind }) {
  const { state, retry } = useStudioFetch(kind, true);
  if (state.status === "loading") return <Skeletons />;
  if (state.status === "error") {
    return (
      <div role="status" className="flex flex-col items-start gap-3 rounded-xl border border-[#d9e6fa] bg-[#eef5ff] p-4 text-[#07122b]">
        <p>{state.message}</p>
        {state.retryable ? (
          <Button type="button" variant="outline" className="h-11 cursor-pointer sm:h-9" onClick={retry}>
            Retry
          </Button>
        ) : null}
      </div>
    );
  }
  return <Rows kind={kind} rows={state.rows} />;
}

/**
 * Read-only list page. `live` comes from the server page (DEPLOY_ENV=development): true reads the ST3b gateway, false shows labelled
 * sample data, undefined means "still deciding" and shows skeletons. No create, edit or delete exists in v1.
 */
export function StudioListPage({ kind, live }: { kind: StudioKind; live?: boolean }) {
  const copy = COPY[kind];
  const sample = kind === "plugins" ? SAMPLE_PLUGINS : SAMPLE_SCHEDULES;
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-3xl sm:text-4xl">{copy.title}</h1>
          {live === false ? <SampleBadge /> : null}
        </div>
        <p className="text-[#4a5878]">{copy.intro}</p>
        {live === false ? <p className="text-sm text-[#4a5878]">Sample data. Real rows load when Studio runs in development.</p> : null}
      </div>
      {live === undefined ? <Skeletons /> : live ? <Live kind={kind} /> : <Rows kind={kind} rows={sample.rows} />}
    </div>
  );
}
