"use client";

import { useCallback, useEffect, useState } from "react";
import type { Sourced } from "@/lib/dashboard/source/types";
import { InboxDecisionSchema, InboxListSchema, type InboxAction, type InboxList } from "@/lib/studio";

/** How an answer went: saved, answered already somewhere else (the list reloads), or not saved. */
export type DecideOutcome = "saved" | "already" | "failed";

/**
 * Reads the inbox (`GET /api/studio/inbox`) and answers its items (`POST /api/inbox/:id/decide`). `undefined` means still loading.
 * Every failure maps to a fixed code: a raw status or body never reaches the screen.
 */
export function useInbox(enabled: boolean) {
  const [value, setValue] = useState<Sourced<InboxList> | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  const retry = useCallback(() => {
    setValue(undefined);
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const ctl = new AbortController();
    const fail = (code: "unavailable" | "rate_limited" | "bad_data") => setValue({ status: "error", mode: "live", code });
    (async () => {
      try {
        const res = await fetch("/api/studio/inbox", { signal: ctl.signal, headers: { accept: "application/json" } });
        if (!res.ok) return fail(res.status === 429 ? "rate_limited" : "unavailable");
        const parsed = InboxListSchema.safeParse(await res.json().catch(() => null));
        if (!parsed.success) return fail("bad_data");
        if (parsed.data.items.length === 0) return setValue({ status: "empty", mode: "live", reason: "no_data" });
        setValue({ status: "ok", mode: "live", isSample: false, asOf: new Date().toISOString(), data: parsed.data });
      } catch {
        if (!ctl.signal.aborted) fail("unavailable");
      }
    })();
    return () => ctl.abort();
  }, [enabled, attempt]);

  /** Answers one item, never several (#177 item 4). Saved: the item shows its decision at once, as decided by you. Already answered: the list reloads to show what was decided. */
  const decide = useCallback(async (id: string, action: InboxAction): Promise<DecideOutcome> => {
    let outcome: DecideOutcome = "failed";
    try {
      const res = await fetch(`/api/inbox/${encodeURIComponent(id)}/decide`, {
        method: "POST", headers: { accept: "application/json", "content-type": "application/json" }, body: JSON.stringify({ action }),
      });
      if (res.status === 409) outcome = "already";
      else if (res.ok) {
        const parsed = InboxDecisionSchema.safeParse(await res.json().catch(() => null));
        if (parsed.success) {
          const decidedAt = new Date().toISOString();
          setValue((v) => (v?.status === "ok" ? { ...v, data: { items: v.data.items.map((i) => (i.id === id ? { ...i, status: parsed.data.status, decidedAt, decidedBy: "you" as const, cost: undefined } : i)) } } : v));
          outcome = "saved";
        }
      }
    } catch {
      outcome = "failed";
    }
    if (outcome === "already") setAttempt((n) => n + 1);
    return outcome;
  }, []);

  return { value, retry, decide };
}
