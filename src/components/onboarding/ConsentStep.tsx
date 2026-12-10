"use client";

import { useState } from "react";
import { ConsentGate } from "@/components/app/states";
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
 * Shown when the Guide refuses a turn with consent_required (A1), or when the first run waits on the terms: a new founder accepts
 * the terms once, then the same turn is sent again. Built on the app ConsentGate (issue #246, B6), with "I agree" as its one primary.
 * The wording is a placeholder until the founder approves it.
 */
export function ConsentStep({ version, onAccepted }: { version: string; onAccepted: () => void }) {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");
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
    <ConsentGate title={COPY.consentTitle} busy={state === "busy"} error={state === "failed" ? COPY.consentFailed : null} onAgree={() => void accept()}>
      <p className="m-0 text-(--app-text-muted)">{COPY.consentPlaceholder}</p>
      <p className="m-0 mt-2">{COPY.consentBody}</p>
    </ConsentGate>
  );
}
