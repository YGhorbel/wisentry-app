"use client";

import { useId, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { COPY } from "./copy";

const post = (version: string) => fetch("/api/consent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version }) });

/** The version to accept: the one the refused turn named, else the current one from GET /api/consent. */
async function versionToAccept(known: string): Promise<string | null> {
  if (known) return known;
  const r = await fetch("/api/consent");
  const v = r.ok ? ((await r.json()) as { version?: unknown }).version : null;
  return typeof v === "string" && v ? v : null;
}

/**
 * Shown when the Guide refuses a turn with consent_required (A1): a new founder accepts the terms once, then the same turn is sent again.
 * The wording is a placeholder until the founder approves it.
 */
export function ConsentStep({ version, onAccepted }: { version: string; onAccepted: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
  const titleId = useId();
  const accept = async () => {
    setState("busy");
    try {
      const v = await versionToAccept(version);
      if (!v || !(await post(v)).ok) throw new Error("consent failed");
      onAccepted();
    } catch {
      setState("failed");
    }
  };
  return (
    <section role="region" aria-labelledby={titleId} className="flex flex-col gap-2 rounded-2xl border border-line bg-card p-4">
      <h2 id={titleId} className="m-0 font-display text-lg font-semibold text-foreground">{COPY.consentTitle}</h2>
      <p className="m-0 text-sm text-muted-foreground">{COPY.consentPlaceholder}</p>
      <p className="m-0 text-sm text-foreground">{COPY.consentBody}</p>
      {state === "failed" ? <p role="alert" className="m-0 text-sm text-danger">{COPY.consentFailed}</p> : null}
      <div>
        <Button type="button" variant="default" disabled={state === "busy"} onClick={() => void accept()} className="h-11 px-5 text-base">
          {state === "busy" ? COPY.consentBusy : COPY.consentAccept}
        </Button>
      </div>
    </section>
  );
}
