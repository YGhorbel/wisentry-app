"use client";

import { ChevronRightIcon } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { RunDetailBodySchema, formatRunSeconds, runFooterLine, type RunRow, type RunStep } from "@/lib/studio";

export type RunStepsState = { kind: "idle" } | { kind: "loading" } | { kind: "error" } | { kind: "ready"; steps: RunStep[] };

/**
 * The steps of one run. Sample rows carry their steps. Live rows (H5, dev Studio only) load them from GET /api/studio/runs/:runId the first
 * time they open; a failed load is tried again on the next open. Only RunRow fields are read, so no raw status or body is ever shown.
 */
export function useRunSteps(run: RunRow, live: boolean) {
  const [state, setState] = useState<RunStepsState>({ kind: "idle" });
  const ensure = useCallback(async () => {
    if (!live || state.kind === "loading" || state.kind === "ready") return;
    setState({ kind: "loading" });
    try {
      const res = await fetch(`/api/studio/runs/${encodeURIComponent(run.id)}`, { headers: { accept: "application/json" } });
      const parsed = res.ok ? RunDetailBodySchema.safeParse(await res.json().catch(() => null)) : null;
      setState(parsed?.success ? { kind: "ready", steps: parsed.data.run.steps } : { kind: "error" });
    } catch {
      setState({ kind: "error" });
    }
  }, [live, run.id, state.kind]);
  return { state: live ? state : ({ kind: "ready", steps: run.steps } as const), ensure };
}

const stepTime = (ms: number | null) => (ms === null ? "no time" : formatRunSeconds(ms));
const panel = "m-0 pt-2 text-sm text-(--app-text-muted)";

/** Timed step list for one run, with the error code of a failed step. Shared by the inline footer and the Runs page. */
export function RunSteps({ state, id }: { state: RunStepsState; id: string }) {
  if (state.kind === "idle" || state.kind === "loading") return <p id={id} aria-busy="true" className={panel}>Loading steps…</p>;
  if (state.kind === "error") return <p id={id} role="status" className={panel}>Steps could not load. Try again.</p>;
  if (state.steps.length === 0) return <p id={id} className={panel}>No steps recorded.</p>;
  return (
    <ol id={id} className="m-0 flex list-none flex-col gap-1 p-0 pt-2 text-sm text-(--app-text-muted)">
      {state.steps.map((s, i) => (
        <li key={`${s.name}-${i}`} className="flex justify-between gap-3">
          <span className="min-w-0 break-words">
            {i + 1}. {s.name}
            {s.errorCode ? <span className="font-mono text-(--app-danger)"> {s.errorCode}</span> : null}
          </span>
          <span className="shrink-0 font-mono">{stepTime(s.ms)}</span>
        </li>
      ))}
    </ol>
  );
}

/** One line under an answer ("6 sources, $0.04, 41 s") that opens the step list. Text only, no write control. `live` only in the dev Studio. */
export function RunFooter({ run, live = false }: { run: RunRow; live?: boolean }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const { state, ensure } = useRunSteps(run, live);
  return (
    <div className="mt-2 text-sm text-(--app-text-muted)">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          if (!open) void ensure();
          setOpen((o) => !o);
        }}
        className="inline-flex min-h-6 items-center gap-1 rounded font-mono focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-(--app-focus)"
      >
        <ChevronRightIcon aria-hidden className={`size-4 transition-transform motion-reduce:transition-none ${open ? "rotate-90" : ""}`} />
        {runFooterLine(run)}
      </button>
      {open ? <RunSteps state={state} id={id} /> : null}
    </div>
  );
}
