"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { Skeleton } from "@/components/shadcn/skeleton";
import { engineName, viaLabel } from "@/lib/studio/claims";
import { GapListSchema, SAMPLE_GAPS, sourceLabelCopy, type GapList, type GapRow, type SourceLabel, type SourceRow } from "@/lib/studio/gaps";
import { SampleBadge } from "./SampleBadge";

const card = "flex min-w-0 flex-col gap-2 rounded-xl border border-[#d9e6fa] bg-white p-4";
const note = "text-sm text-[#4a5878]";
const h2 = "text-xl font-medium text-[#07122b]";
const link = "break-words text-[#0a4fc4] underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0a6cff]";
const REL = "noopener noreferrer nofollow";
const BADGE: Record<SourceLabel, string> = {
  owned: "border-[#d9e6fa] bg-[#eef5ff] text-[#00297a]",
  earned: "border-[#d9e6fa] bg-white text-[#4a5878]",
  competitor: "border-[#b42318] bg-white text-[#b42318]",
};

function Source({ row }: { row: SourceRow }) {
  return (
    <li className={card}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="min-w-0 break-words font-medium text-[#07122b]">{row.domain}</p>
        <Badge variant="outline" className={BADGE[row.label]}>{sourceLabelCopy(row.label)}</Badge>
      </div>
      <p className={note}>
        Cited {row.citations} {row.citations === 1 ? "time" : "times"} across {row.questions} {row.questions === 1 ? "question" : "questions"}
      </p>
      {row.urls.length > 0 ? (
        <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
          {row.urls.map((u, i) => (
            <li key={i} className="min-w-0">
              <a href={u.url} target="_blank" rel={REL} className={link}>{u.title}</a> <span className="text-[#4a5878]">({u.count})</span>
            </li>
          ))}
        </ul>
      ) : null}
    </li>
  );
}

function Gap({ row }: { row: GapRow }) {
  return (
    <li className={card}>
      <p className="min-w-0 break-words font-medium text-[#07122b]">{row.promptText}</p>
      {row.tags.length > 0 ? (
        <div className="flex flex-wrap gap-1">
          {row.tags.map((t, i) => <Badge key={i} variant="outline" className="border-[#d9e6fa] bg-white text-[#4a5878]">{t}</Badge>)}
        </div>
      ) : null}
      <p className={note}>
        {row.gapAnswers} of {row.answers} {row.answers === 1 ? "answer" : "answers"} without you
        {" · last "}
        <time dateTime={row.lastDay}>{row.lastDay}</time>
      </p>
      <p className={note}>{row.engines.map((e) => `${engineName(e.engineId)} ${viaLabel(e.surface)}`).join(", ")}</p>
      {row.competitors.length > 0 ? <p className="break-words text-sm text-[#07122b]">Competitors shown: {row.competitors.join(", ")}</p> : null}
      {row.sources.length > 0 ? (
        <div className="flex flex-col gap-1">
          <p className="text-sm font-medium text-[#07122b]">Cited in these answers</p>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {row.sources.map((s) => (
              <li key={s.domain} className="min-w-0 break-words">
                <span className="text-[#07122b]">{s.domain}</span> <span className="text-[#4a5878]">({sourceLabelCopy(s.label)}, {s.count})</span>
                {s.urls.map((u, i) => (
                  <span key={i}>
                    {" "}
                    <a href={u.url} target="_blank" rel={REL} className={link}>{u.title}</a>
                  </span>
                ))}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </li>
  );
}

function Lists({ data }: { data: GapList }) {
  const { owned, earned, competitor } = data.counts;
  return (
    <>
      <section aria-labelledby="gaps-sources" className="flex flex-col gap-3">
        <h2 id="gaps-sources" className={h2}>Cited sources</h2>
        {data.sources.length === 0 ? (
          <p className={note}>No cited sources in this window yet.</p>
        ) : (
          <>
            <p className={note}>
              Last {data.window.days} days, {data.answers} {data.answers === 1 ? "answer" : "answers"}: {owned} citations of your site, {earned} third-party, {competitor} competitor sites.
            </p>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {data.sources.map((row) => <Source key={row.domain} row={row} />)}
            </ul>
          </>
        )}
      </section>
      <section aria-labelledby="gaps-questions" className="flex flex-col gap-3">
        <h2 id="gaps-questions" className={h2}>Questions where a competitor shows and you don&apos;t</h2>
        {data.gaps.length === 0 ? (
          <p className={note}>No gaps found in this window.</p>
        ) : (
          <>
            <p className={note}>{data.gapQuestions} of {data.questions} questions. Answers count once the judge has read them.</p>
            <ul className="m-0 flex list-none flex-col gap-3 p-0">
              {data.gaps.map((row, i) => <Gap key={i} row={row} />)}
            </ul>
          </>
        )}
      </section>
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

type Load = { kind: "loading" } | { kind: "ready"; data: GapList } | { kind: "error"; message: string; retryable: boolean };
const UNAVAILABLE = { message: "AI sources are not available right now. Try again.", retryable: true };
/** Fixed sentences: the gateway's status or body is never shown. */
const MESSAGES: Record<number, { message: string; retryable: boolean }> = {
  404: { message: "Studio only runs in development for now.", retryable: false },
  429: { message: "Too many requests. Wait a moment.", retryable: true },
};

/** GET /api/studio/gaps, checked against GapListSchema before anything renders. */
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
        const res = await fetch("/api/studio/gaps", { signal: ctl.signal, headers: { accept: "application/json" } });
        if (!res.ok) return setLoad({ kind: "error", ...(MESSAGES[res.status] ?? UNAVAILABLE) });
        const parsed = GapListSchema.safeParse(await res.json().catch(() => null));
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
  return <Lists data={load.data} />;
}

/**
 * #177 item 5: the sources AI engines cite for the founder's questions (owned, earned, competitor) and the questions where a competitor
 * shows and the brand does not. Read only. `live` comes from the server page (dev Studio with the agents server configured); false (the
 * default) shows the labelled sample and makes no call; `pending` shows skeletons.
 */
export function GapsPage({ live = false, pending = false }: { live?: boolean; pending?: boolean }) {
  const sample = !live && !pending;
  return (
    <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-5 px-4 py-8">
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-3xl sm:text-4xl">AI sources and gaps</h1>
          {sample ? <SampleBadge /> : null}
        </div>
        <p className="text-[#4a5878]">Which sites AI engines cite for your questions, and where a competitor shows up without you.</p>
        {sample ? <p className={note}>Sample data. These sources are examples, not answers about your brand. Real sources load when Studio runs in development.</p> : null}
      </div>
      {pending ? <Skeletons /> : live ? <Live /> : <Lists data={SAMPLE_GAPS} />}
    </div>
  );
}
