"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { Progress } from "@/components/shadcn/progress";
import { DAY_RAISE_USD, RUN_CEILINGS_USD, SpendUsageSchema, formatUsd, type SpendAction, type SpendUsage as Usage } from "@/lib/studio";

const note = "text-sm text-(--app-text-muted)";
const box = "min-w-0 rounded-lg border border-(--app-divider) p-3";
const value = "m-0 font-mono text-2xl text-(--app-text) break-words";
const bar = "[&_[data-slot=progress-indicator]]:motion-reduce:transition-none";
/** Fixed texts: the answer from the server is never shown, so no detail can leak. */
const SAVED: Record<SpendAction, string> = {
  raise_limit: `Limit raised by $${DAY_RAISE_USD} for today. Stopped runs can start again.`,
  wait: "Waiting. Runs start again at 00:00 UTC.",
};
const NOT_SAVED = "Could not save your answer. Try again.";

type Load = { kind: "loading" } | { kind: "empty" } | { kind: "ready"; usage: Usage };

/** Reads GET /api/studio/usage. Any failure or a body that does not match the schema is an empty state: no number is ever guessed. */
async function readUsage(signal?: AbortSignal): Promise<Usage | null> {
  try {
    const res = await fetch("/api/studio/usage", { signal, headers: { accept: "application/json" } });
    if (!res.ok) return null;
    const parsed = SpendUsageSchema.safeParse(await res.json().catch(() => null));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

const pct = (spent: number, cap: number) => (cap > 0 ? Math.min(100, (spent / cap) * 100) : 100);

function Meter({ label, spent, cap }: { label: string; spent: number; cap: number }) {
  return (
    <div className={box}>
      <dt className={note}>{label}</dt>
      <dd className="m-0 flex flex-col gap-2">
        <span className={value}>{`${formatUsd(spent)} of ${formatUsd(cap)}`}</span>
        <Progress value={pct(spent, cap)} aria-label={label} className={bar} />
      </dd>
    </div>
  );
}

function CapState({ usage, busy, onAnswer }: { usage: Usage; busy: boolean; onAnswer: (a: SpendAction) => void }) {
  if (usage.state === "ok") return null;
  const total = usage.state === "total_cap";
  // At the overall cap a raise is never offered, whatever the item says: the overall cap is the founder's setting.
  const actions = (usage.capItem?.actions ?? []).filter((a) => !total || a === "wait");
  return (
    <div className="flex min-w-0 flex-col gap-3 rounded-lg border border-(--app-warning)/40 bg-(--app-warning)/10 p-3">
      <p className="m-0 break-words text-(--app-text)">
        {total
          ? `Wisentry reached its overall limit of ${formatUsd(usage.total.capUsd)} for today. Nothing more runs until 00:00 UTC.`
          : `This project reached its ${formatUsd(usage.project.capUsd)} limit for today. Runs are stopped until you raise the limit or the day ends at 00:00 UTC.`}
      </p>
      {actions.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {actions.includes("raise_limit") && (
            <Button type="button" disabled={busy} onClick={() => onAnswer("raise_limit")} className="motion-reduce:transition-none">
              {`Raise limit (+$${DAY_RAISE_USD} today)`}
            </Button>
          )}
          {actions.includes("wait") && (
            <Button type="button" variant="outline" disabled={busy} onClick={() => onAnswer("wait")} className="motion-reduce:transition-none">
              Wait
            </Button>
          )}
        </div>
      ) : (
        !total && <p className={`${note} m-0`}>A raise or wait is offered here once a run is stopped by this limit.</p>
      )}
    </div>
  );
}

/** H22: today's spend for the current project against the day caps, from the spend store only. */
export function SpendUsage() {
  const [load, setLoad] = useState<Load>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    const ctl = new AbortController();
    readUsage(ctl.signal).then((u) => {
      if (!ctl.signal.aborted) setLoad(u ? { kind: "ready", usage: u } : { kind: "empty" });
    });
    return () => ctl.abort();
  }, []);

  const answer = useCallback(async (action: SpendAction) => {
    if (load.kind !== "ready" || !load.usage.capItem) return;
    setBusy(true);
    setMessage("");
    try {
      const res = await fetch(`/api/inbox/${load.usage.capItem.id}/decide`, {
        method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify({ action }),
      });
      if (!res.ok) throw new Error("not saved");
      const u = await readUsage();
      setLoad(u ? { kind: "ready", usage: u } : { kind: "empty" });
      setMessage(SAVED[action]);
    } catch {
      setMessage(NOT_SAVED);
    } finally {
      setBusy(false);
    }
  }, [load]);

  return (
    <section aria-labelledby="spend-h" className="flex min-w-0 flex-col gap-3">
      <h3 id="spend-h" className="text-lg">Spend</h3>
      {load.kind === "loading" && <p className={note} aria-busy="true">Loading spend…</p>}
      {load.kind === "empty" && <p className={note}>Spend is not available right now.</p>}
      {load.kind === "ready" && (
        <>
          <p className={`${note} m-0`}>
            Today, <time dateTime={load.usage.day}>{load.usage.day}</time> (UTC), for this project.
          </p>
          <CapState usage={load.usage} busy={busy} onAnswer={answer} />
          <p role="status" aria-live="polite" className={`${note} m-0 min-h-0 empty:hidden`}>{message}</p>
          <dl className="m-0 grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Meter label="This project today" spent={load.usage.project.spentUsd} cap={load.usage.project.capUsd} />
            <Meter label="All projects today" spent={load.usage.total.spentUsd} cap={load.usage.total.capUsd} />
            <div className={box}>
              <dt className={note}>Raised today</dt>
              <dd className={value}>{load.usage.project.raiseUsd > 0 ? `+${formatUsd(load.usage.project.raiseUsd)}` : "None"}</dd>
            </div>
            <div className={box}>
              <dt className={note}>This month, this project</dt>
              <dd className={value}>{formatUsd(load.usage.monthSpentUsd)}</dd>
            </div>
          </dl>
          {load.usage.monthSpentUsd === 0 && <p className={`${note} m-0`}>No spend recorded this month.</p>}
          <h4 className="text-base">Most one run may spend</h4>
          <dl className="m-0 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {RUN_CEILINGS_USD.map((c) => (
              <div key={c.kind} className={box}>
                <dt className={note}>{c.label}</dt>
                <dd className="m-0 font-mono text-lg text-(--app-text)">{formatUsd(c.usd)}</dd>
              </div>
            ))}
          </dl>
        </>
      )}
    </section>
  );
}
