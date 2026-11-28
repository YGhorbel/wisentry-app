"use client";

import { ChevronRightIcon } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import { RunListSchema, formatRunCost, formatRunSeconds, SAMPLE_RUNS, type RunList, type RunRow } from "@/lib/studio";
import { RunSteps, useRunSteps } from "./RunFooter";
import { SampleBadge } from "./SampleBadge";

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-[#d9e6fa] bg-white p-4";
const note = "text-sm text-[#4a5878]";
/** Fixed UTC format so server and client render the same text. */
const day = (iso: string) => iso.slice(0, 10);
const LABEL: Record<RunRow["status"], string> = { ok: "OK", failed: "Failed", running: "Running", waiting: "Waiting", stopped: "Stopped" };

function Row({ run, live }: { run: RunRow; live: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { state, ensure } = useRunSteps(run, live);
  const failed = run.status === "failed";
  return (
    <li className={card}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-words font-medium text-[#07122b]">{run.what}</p>
        <Badge variant="outline" className={failed ? "border-[#b42318] bg-white text-[#b42318]" : "border-[#d9e6fa] bg-[#eef5ff] text-[#00297a]"}>
          {`${LABEL[run.status]}${run.failure ? ` (${run.failure})` : ""}`}
        </Badge>
      </div>
      <p className={note}>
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
        onClick={() => {
          if (!open) void ensure();
          setOpen((o) => !o);
        }}
        className="inline-flex min-h-6 w-fit items-center gap-1 rounded text-sm text-[#0a4fc4] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a6cff]"
      >
        <ChevronRightIcon aria-hidden className={`size-4 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        Steps
      </button>
      {open ? <RunSteps state={state} id={id} /> : null}
    </li>
  );
}

function Spend({ spendUsd, capUsd }: { spendUsd: number; capUsd: number }) {
  return (
    <p className={note}>
      Spend this month: <span className="font-mono">{formatRunCost(spendUsd)}</span> of <span className="font-mono">{formatRunCost(capUsd)}</span>
    </p>
  );
}

function Rows({ rows, live }: { rows: RunRow[]; live: boolean }) {
  if (rows.length === 0) return <p className={note}>No runs yet for this project.</p>;
  return (
    <ul className="m-0 flex list-none flex-col gap-3 p-0">
      {rows.map((run) => (
        <Row key={run.id} run={run} live={live} />
      ))}
    </ul>
  );
}

function Skeletons() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-3">
      {[0, 1, 2].map((n) => (
        <Skeleton key={n} className="h-24 w-full rounded-xl motion-reduce:animate-none" />
      ))}
    </div>
  );
}

type Load = { kind: "loading" } | { kind: "ready"; list: RunList } | { kind: "error"; message: string; retryable: boolean };
const UNAVAILABLE = { message: "Runs are not available right now. Try again.", retryable: true };
/** Fixed sentences: the gateway's status or body is never shown. */
const MESSAGES: Record<number, { message: string; retryable: boolean }> = {
  404: { message: "Studio only runs in development for now.", retryable: false },
  429: { message: "Too many requests. Wait a moment.", retryable: true },
};

/** H5: the newest runs from GET /api/studio/runs, checked against RunListSchema before anything renders. */
function Live() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setLoad({ kind: "loading" });
    setAttempt((n) => n + 1);
  }, []);
  useEffect(() => {
    const ctl = new AbortController();
    (async () => {
      try {
        const res = await fetch("/api/studio/runs", { signal: ctl.signal, headers: { accept: "application/json" } });
        if (!res.ok) return setLoad({ kind: "error", ...(MESSAGES[res.status] ?? UNAVAILABLE) });
        const parsed = RunListSchema.safeParse(await res.json().catch(() => null));
        setLoad(parsed.success ? { kind: "ready", list: parsed.data } : { kind: "error", ...UNAVAILABLE });
      } catch {
        if (!ctl.signal.aborted) setLoad({ kind: "error", ...UNAVAILABLE });
      }
    })();
    return () => ctl.abort();
  }, [attempt]);

  if (load.kind === "loading") return <Skeletons />;
  if (load.kind === "error") {
    return (
      <div role="status" className="flex flex-col items-start gap-3 rounded-xl border border-[#d9e6fa] bg-[#eef5ff] p-4 text-[#07122b]">
        <p>{load.message}</p>
        {load.retryable ? (
          <Button type="button" variant="outline" className="h-11 cursor-pointer sm:h-9" onClick={retry}>
            Retry
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <>
      <Spend spendUsd={load.list.spendUsd} capUsd={load.list.capUsd} />
      <Rows rows={load.list.rows} live />
    </>
  );
}

/**
 * Read-only run list. `live` comes from the server page (dev Studio with the agents server configured): true reads the H5 gateway and never
 * shows the sample badge; false (the default) shows labelled sample rows and makes no call; `pending` (still deciding) shows the heading only.
 */
export function RunsPage({ live = false, pending = false }: { live?: boolean; pending?: boolean }) {
  const sample = !live && !pending;
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-3xl sm:text-4xl">Runs</h1>
          {sample ? <SampleBadge /> : null}
        </div>
        <p className="text-[#4a5878]">What each run cost and what it did.</p>
        {sample ? (
          <>
            <Spend spendUsd={SAMPLE_RUNS.spendUsd} capUsd={SAMPLE_RUNS.capUsd} />
            <p className={note}>Sample data. These rows are examples, not your runs. Real runs load when Studio runs in development.</p>
          </>
        ) : null}
      </div>
      {pending ? <Skeletons /> : live ? <Live /> : <Rows rows={SAMPLE_RUNS.rows} live={false} />}
    </div>
  );
}
