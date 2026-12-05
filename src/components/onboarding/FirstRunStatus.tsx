"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { FIRST_RUN_STEP_NAMES, FirstRunViewSchema, packClassOf, type FirstRunStep, type FirstRunView } from "@/lib/first-run-view";
import { COPY } from "./copy";

/** Poll pace and cap: a crawl can take a few minutes; after the cap the panel asks for a reload instead of polling on. */
export const FIRST_RUN_POLL_MS = 4000;
export const FIRST_RUN_MAX_POLLS = 60;

type State = { kind: "loading" } | { kind: "hidden" } | { kind: "unavailable" } | { kind: "view"; view: FirstRunView; capped: boolean };

const stepText = (s: FirstRunStep | undefined) => {
  if (!s) return COPY.firstRun.working;
  return (s.code && COPY.firstRun.codes[s.code]) || COPY.firstRun.states[s.state];
};

/**
 * The first run's status after the Brief is saved (A3). It reads GET /api/projects/first-run, polls while the run is
 * not started or running, and stops on done, failed, no_class (no class to run under), a 404 (first run not available here), an error or
 * the cap. Only fixed copy is shown: the body is checked against the strict schema, step codes and the pack's class map to COPY.
 */
export function FirstRunStatus({ fetchFn }: { fetchFn?: typeof fetch }) {
  const [state, setState] = useState<State>({ kind: "loading" });

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let polls = 0;
    const poll = async () => {
      polls += 1;
      let next: State;
      try {
        const res = await (fetchFn ?? fetch)("/api/projects/first-run", { method: "GET", cache: "no-store" });
        if (res.status === 404) next = { kind: "hidden" };
        else if (!res.ok) next = { kind: "unavailable" };
        else {
          const parsed = FirstRunViewSchema.safeParse(await res.json().catch(() => null));
          next = parsed.success ? { kind: "view", view: parsed.data, capped: false } : { kind: "unavailable" };
        }
      } catch {
        next = { kind: "unavailable" };
      }
      if (stopped) return;
      // no_class: the kick claimed nothing, so polling cannot change the answer.
      const working = next.kind === "view" && next.view.code !== "no_class" && (next.view.status === "not_started" || next.view.status === "running");
      if (working && polls >= FIRST_RUN_MAX_POLLS) next = { ...(next as Extract<State, { kind: "view" }>), capped: true };
      setState(next);
      if (working && polls < FIRST_RUN_MAX_POLLS) timer = setTimeout(poll, FIRST_RUN_POLL_MS);
    };
    void poll();
    return () => { stopped = true; if (timer) clearTimeout(timer); };
  }, [fetchFn]);

  if (state.kind === "hidden") return null;
  if (state.kind === "loading") return <p className="mt-2 text-muted-foreground">{COPY.firstRun.notStarted}</p>;
  if (state.kind === "unavailable") return <p className="mt-2 text-muted-foreground">{COPY.firstRun.unavailable}</p>;
  const { view, capped } = state;
  if (view.code === "no_class") return <p className="mt-2 font-medium text-foreground">{COPY.firstRun.noClass}</p>;
  const headline = capped && view.status === "not_started" ? COPY.firstRun.slow : COPY.firstRun[view.status === "not_started" ? "notStarted" : view.status];
  return (
    <div className="mt-2 flex flex-col gap-2">
      <p className="font-medium text-foreground">{headline}</p>
      {view.packRef ? <p className="text-muted-foreground">{COPY.firstRun.pack(COPY.firstRun.packs[packClassOf(view.packRef)])}</p> : null}
      {view.status === "not_started" ? null : (
        <ul className="m-0 list-none p-0 text-muted-foreground">
          {FIRST_RUN_STEP_NAMES.map((name) => (
            <li key={name} data-step={name} className="flex flex-wrap gap-x-2">
              <span className="text-foreground">{COPY.firstRun.steps[name]}</span>
              <span>{view.steps?.[name] || view.status === "running" ? stepText(view.steps?.[name]) : COPY.firstRun.states.failed}</span>
            </li>
          ))}
        </ul>
      )}
      {view.status === "done" || view.status === "failed" ? (
        <Link href="/dashboard" className="inline-flex min-h-11 items-center text-sm font-medium text-azure-link underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-azure">
          {COPY.firstRun.board}
        </Link>
      ) : null}
    </div>
  );
}
