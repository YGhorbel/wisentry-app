"use client";

import { ChevronRightIcon } from "lucide-react";
import { useCallback, useEffect, useId, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { RunListSchema, formatRunCost, formatRunSeconds, SAMPLE_RUNS, type RunList, type RunRow } from "@/lib/studio";
import { RunNow } from "./RunNow";
import { RunSteps, useRunSteps } from "./RunFooter";
import { ErrorState, LoadingState, SampleBadge } from "@/components/app/states";

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-(--app-divider) bg-white p-4";
const note = "text-sm text-(--app-text-muted)";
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
        <p className="min-w-0 break-words font-medium text-(--app-text)">{run.what}</p>
        <Badge variant="outline" className={failed ? "border-(--app-danger) bg-white text-(--app-danger)" : "border-(--app-divider) bg-(--app-sidebar) text-(--app-heading)"}>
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
        className="inline-flex min-h-6 w-fit items-center gap-1 rounded text-sm text-link focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--app-focus)"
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
  return <LoadingState label="runs" rowClassName="h-24" />;
}

type Load = { kind: "loading" } | { kind: "ready"; list: RunList } | { kind: "error"; message: string; retryable: boolean };
const UNAVAILABLE = { message: "Runs are not available right now. Try again.", retryable: true };
/** Fixed sentences: the gateway's status or body is never shown. */
const MESSAGES: Record<number, { message: string; retryable: boolean }> = {
  404: { message: "Studio only runs in development for now.", retryable: false },
  429: { message: "Too many requests. Wait a moment.", retryable: true },
};

/** H5: the newest runs from GET /api/studio/runs, checked against RunListSchema before anything renders. A7: "Run now" sits above, outside the load state. */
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

  return (
    <>
      <RunNow onStarted={retry} />
      {load.kind === "loading" ? (
        <Skeletons />
      ) : load.kind === "error" ? (
        <ErrorState message={load.message} onRetry={load.retryable ? retry : undefined} />
      ) : (
        <>
          <Spend spendUsd={load.list.spendUsd} capUsd={load.list.capUsd} />
          <Rows rows={load.list.rows} live />
        </>
      )}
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
        <p className="text-(--app-text-muted)">What each run cost and what it did.</p>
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
