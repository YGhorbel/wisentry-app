"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import { aiClaimLabels } from "@/lib/studio/claim-labels";
import { ClaimsCheckSchema, SAMPLE_CLAIMS, claimLabel, engineName, factOriginLabel, viaLabel, type ClaimRow, type ClaimsCheck } from "@/lib/studio/claims";
import { ClaimLabelLegend, EvidenceTypeLabel, VerdictLabel } from "./ClaimLabel";
import { SampleBadge } from "./SampleBadge";

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-[#d9e6fa] bg-white p-4";
const note = "text-sm text-[#4a5878]";
const link = "break-words text-[#0a4fc4] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a6cff]";
const REL = "noopener noreferrer nofollow";
/** P5 (#182): an AI-claim row carries both labels, Observed (a quote from a stored answer) and the check's verdict; the reason stays in words. */
function Claim({ row }: { row: ClaimRow }) {
  const labels = aiClaimLabels(row);
  return (
    <li className={card}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 break-words font-medium text-[#07122b]">{row.claim}</p>
        <div className="flex flex-wrap items-center gap-1.5">
          <EvidenceTypeLabel type={labels.evidence} />
          <VerdictLabel verdict={labels.verdict} />
        </div>
      </div>
      <p className={note}>{claimLabel(row)}</p>
      <p className={note}>
        {engineName(row.engineId)} {viaLabel(row.surface)}
        {" · "}
        <time dateTime={row.day}>{row.day}</time>
      </p>
      {row.promptText ? <p className={`${note} break-words`}>Prompt: {row.promptText}</p> : null}
      {row.facts.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-[#07122b]">{row.label === "unverified" ? "Closest facts" : "Your facts"}</p>
          <ul className="m-0 flex list-disc flex-col gap-1 pl-5 text-sm text-[#07122b]">
            {row.facts.map((f, i) => (
              <li key={i} className="break-words">
                <span>{f.text}</span>{" "}
                {f.url ? (
                  <a href={f.url} target="_blank" rel={REL} className={link}>({factOriginLabel(f.origin)})</a>
                ) : (
                  <span className="text-[#4a5878]">({factOriginLabel(f.origin)})</span>
                )}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {row.citations.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-[#07122b]">Cited by the engine</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {row.citations.map((c, i) => (
              <li key={i} className="min-w-0">
                <a href={c.url} target="_blank" rel={REL} className={link}>{c.title}</a> <span className="text-[#4a5878]">{c.domain}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

function Summary({ data }: { data: ClaimsCheck }) {
  const { supported, contradicted, unverified } = data.counts;
  return (
    <p className={note}>
      Last {data.window.days} days: {contradicted} contradict your facts, {supported} match, {unverified} not settled.
    </p>
  );
}

function Claims({ data }: { data: ClaimsCheck }) {
  if (data.claims.length === 0) return <p className={note}>No AI answers mention your brand in this window yet.</p>;
  return (
    <>
      <Summary data={data} />
      {data.checked ? null : <p className={note}>No checker is connected yet, so claims are listed with the closest facts for you to compare.</p>}
      <ul className="m-0 flex list-none flex-col gap-3 p-0">
        {data.claims.map((row, i) => (
          <Fragment key={i}>
            <Claim row={row} />
            {i === 0 ? <li className="-mt-1 px-1"><ClaimLabelLegend verdicts /></li> : null}
          </Fragment>
        ))}
      </ul>
    </>
  );
}

function Skeletons() {
  return (
    <div aria-busy="true" aria-label="Loading" className="flex flex-col gap-3">
      {[0, 1, 2].map((n) => <Skeleton key={n} className="h-24 w-full rounded-xl motion-reduce:animate-none" />)}
    </div>
  );
}

type Load = { kind: "loading" } | { kind: "ready"; data: ClaimsCheck } | { kind: "error"; message: string; retryable: boolean };
const UNAVAILABLE = { message: "AI claims are not available right now. Try again.", retryable: true };
/** Fixed sentences: the gateway's status or body is never shown. */
const MESSAGES: Record<number, { message: string; retryable: boolean }> = {
  404: { message: "Studio only runs in development for now.", retryable: false },
  429: { message: "Too many requests. Wait a moment.", retryable: true },
};

/** GET /api/studio/claims, checked against ClaimsCheckSchema before anything renders. */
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
        const res = await fetch("/api/studio/claims", { signal: ctl.signal, headers: { accept: "application/json" } });
        if (!res.ok) return setLoad({ kind: "error", ...(MESSAGES[res.status] ?? UNAVAILABLE) });
        const parsed = ClaimsCheckSchema.safeParse(await res.json().catch(() => null));
        setLoad(parsed.success ? { kind: "ready", data: parsed.data } : { kind: "error", ...UNAVAILABLE });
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
  return <Claims data={load.data} />;
}

/**
 * #177 item 2: what AI engines say about the brand, labelled against the founder's facts. Read only. `live` comes from the server page
 * (dev Studio with the agents server configured); false (the default) shows labelled sample claims and makes no call; `pending` shows skeletons.
 */
export function ClaimsPage({ live = false, pending = false }: { live?: boolean; pending?: boolean }) {
  const sample = !live && !pending;
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-3xl sm:text-4xl">AI claims</h1>
          {sample ? <SampleBadge /> : null}
        </div>
        <p className="text-[#4a5878]">What AI engines say about your brand, checked against the facts you confirmed and your own pages.</p>
        {sample ? <p className={note}>Sample data. These claims are examples, not answers about your brand. Real claims load when Studio runs in development.</p> : null}
      </div>
      {pending ? <Skeletons /> : live ? <Live /> : <Claims data={SAMPLE_CLAIMS} />}
    </div>
  );
}
