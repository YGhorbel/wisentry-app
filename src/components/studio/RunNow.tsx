"use client";

import { useState } from "react";
import { Button } from "@/components/shadcn/button";
import { RunNowAnswerSchema, RunNowRefusalSchema, formatRunCost, type RunNowQuote, type RunNowRefusal } from "@/lib/studio";

const note = "text-sm text-(--app-text-muted)";
const ENDPOINT = "/api/visibility/run";

/** Fixed sentences: the gateway's body is never shown, only its refusal code mapped here. */
const REFUSED: Record<RunNowRefusal, string> = {
  monthly_cap: "This run would pass the monthly spend cap. Nothing was started.",
  over_quote: "This run would cost more than the run cap. Nothing was started.",
  paused: "Runs are paused for this project. Nothing was started.",
  no_engines: "No answer engine is selected for this project. Nothing was started.",
  no_prompts: "No prompts are switched on for this project. Nothing was started.",
  no_brand: "This project has no brand yet. Nothing was started.",
  quote_changed: "The quote changed after you saw it. Nothing was started. Ask for a new quote.",
  not_dev: "Run now only uses the free stub engines in development. Nothing was started.",
};
const BY_STATUS: Record<number, string> = {
  401: "Sign in to start a run.",
  404: "Run now only works in development.",
  429: "Too many requests. Wait a moment.",
};
const UNAVAILABLE = "Run now is not available right now. Try again.";

type Phase = { kind: "idle" } | { kind: "busy" } | { kind: "quote"; quote: RunNowQuote };
type Outcome = { phase: Phase; message: string | null; started?: boolean };

/** `confirm` is the fingerprint of the quote shown, or null to ask for a quote. */
async function post(confirm: string | null): Promise<Outcome> {
  const idle: Phase = { kind: "idle" };
  try {
    const res = await fetch(confirm ? `${ENDPOINT}?confirm=1&quote=${encodeURIComponent(confirm)}` : ENDPOINT, { method: "POST", headers: { accept: "application/json" } });
    const body = await res.json().catch(() => null);
    if (res.status === 409) {
      const refusal = RunNowRefusalSchema.safeParse(body);
      return { phase: idle, message: refusal.success ? REFUSED[refusal.data.error] : UNAVAILABLE };
    }
    if (!res.ok) return { phase: idle, message: BY_STATUS[res.status] ?? UNAVAILABLE };
    const answer = RunNowAnswerSchema.safeParse(body);
    if (!answer.success || answer.data.started !== (confirm !== null)) return { phase: idle, message: UNAVAILABLE };
    if (confirm) return { phase: idle, message: "Run started. It shows in the list below when it is recorded.", started: true };
    return { phase: { kind: "quote", quote: answer.data.quote }, message: null };
  } catch {
    return { phase: idle, message: UNAVAILABLE };
  }
}

const quoteLine = (q: RunNowQuote) =>
  `This run asks ${q.jobs} ${q.jobs === 1 ? "question" : "questions"} on ${q.targets.join(", ") || "no engine"}. Worst-case cost: ${formatRunCost(q.usd)} (run cap ${formatRunCost(q.maxUsdRun)}).`;

/**
 * "Run now" (A7, dev Studio only): the first click asks the gateway for the quote and starts nothing; the run starts only on "Confirm run",
 * which sends back the quote's fingerprint, so a plan that changed in between is refused (`quote_changed`) instead of run.
 * Refusals (monthly cap and the rest) show a fixed sentence and offer no confirm. `onStarted` reloads the run list.
 */
export function RunNow({ onStarted }: { onStarted?: () => void }) {
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const [message, setMessage] = useState<string | null>(null);
  const go = async (confirm: string | null) => {
    setPhase({ kind: "busy" });
    setMessage(null);
    const out = await post(confirm);
    setPhase(out.phase);
    setMessage(out.message);
    if (out.started) onStarted?.();
  };
  const busy = phase.kind === "busy";
  return (
    <section aria-label="Run now" className="flex min-w-0 flex-col gap-2">
      {phase.kind === "quote" ? (
        <>
          <p className="text-sm text-(--app-text)">{quoteLine(phase.quote)}</p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" className="min-h-11 w-fit sm:min-h-8" onClick={() => void go(phase.quote.fingerprint)}>
              Confirm run
            </Button>
            <Button type="button" variant="outline" className="min-h-11 w-fit sm:min-h-8" onClick={() => { setPhase({ kind: "idle" }); setMessage(null); }}>
              Cancel
            </Button>
          </div>
        </>
      ) : (
        <Button type="button" variant="outline" className="min-h-11 w-fit sm:min-h-8" disabled={busy} onClick={() => void go(null)}>
          Run now
        </Button>
      )}
      <p role="status" className={note}>
        {message ?? (phase.kind === "idle" ? "Runs the visibility check on the free stub engines. You see the quote before anything starts." : "")}
      </p>
    </section>
  );
}
