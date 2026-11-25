"use client";

import { ChevronRightIcon } from "lucide-react";
import { useId, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { formatRunCost, formatRunSeconds, SAMPLE_RUNS, type RunRow } from "@/lib/studio";
import { RunSteps } from "./RunFooter";
import { SampleBadge } from "./SampleBadge";

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-[#d9e6fa] bg-white p-4";
/** Fixed UTC format so server and client render the same text. */
const day = (iso: string) => iso.slice(0, 10);

function Row({ run }: { run: RunRow }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const failed = run.status === "failed";
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words font-medium text-[#07122b]">{run.what}</p>
        <Badge variant="outline" className={failed ? "border-[#b42318] bg-white text-[#b42318]" : "border-[#d9e6fa] bg-[#eef5ff] text-[#00297a]"}>
          {failed ? `Failed${run.failure ? ` (${run.failure})` : ""}` : "OK"}
        </Badge>
      </div>
      <p className="text-sm text-[#4a5878]">
        <time dateTime={run.startedAt}>{day(run.startedAt)}</time>
        {" · "}
        {run.sources} {run.sources === 1 ? "source" : "sources"}
        {" · "}
        <span className="font-mono">{formatRunCost(run.costUsd)}</span>
        {" · "}
        {formatRunSeconds(run.durationMs)}
      </p>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={`${open ? "Hide" : "Show"} steps for ${run.what}`}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex min-h-6 w-fit items-center gap-1 rounded text-sm text-[#0a4fc4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a6cff]"
      >
        <ChevronRightIcon aria-hidden className={`size-4 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        Steps
      </button>
      {open ? <RunSteps run={run} id={id} /> : null}
    </li>
  );
}

/** Read-only run list on labelled sample data: no run-list route exists upstream yet. */
export function RunsPage() {
  const { rows, spendUsd, capUsd } = SAMPLE_RUNS;
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-3xl sm:text-4xl">Runs</h1>
          <SampleBadge />
        </div>
        <p className="text-[#4a5878]">What each run cost and what it did.</p>
        <p className="text-sm text-[#4a5878]">
          Spend this month: <span className="font-mono">{formatRunCost(spendUsd)}</span> of <span className="font-mono">{formatRunCost(capUsd)}</span>
        </p>
        <p className="text-sm text-[#4a5878]">[PLACEHOLDER: run-list upstream route] These rows are examples, not your runs.</p>
      </div>
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {rows.map((run) => (
          <Row key={run.id} run={run} />
        ))}
      </ul>
    </div>
  );
}
