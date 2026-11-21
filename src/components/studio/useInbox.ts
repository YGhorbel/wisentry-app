"use client";

import { useCallback, useEffect, useState } from "react";
import type { Sourced } from "@/lib/dashboard/source/types";
import { InboxListSchema, type InboxList } from "@/lib/studio";

/**
 * Reads the read-only inbox gateway (`GET /api/studio/inbox`). `undefined` means still loading.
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

  return { value, retry };
}
